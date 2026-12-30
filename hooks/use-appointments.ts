/**
 * HealPoint - patient appointments hook (real `/appointment/get-user-appointments`).
 * Splits the user's appointments into upcoming and past buckets.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import { useAuth } from "@/hooks/use-auth";
import * as appointmentService from "@/services/appointments";
import { isCancelledError, toErrorMessage } from "@/services/api";
import {
  subscribeToAppointmentSync,
  subscribeToQueueSync,
} from "@/services/socket";
import type { Appointment } from "@/types";

const UPCOMING_STATUSES = ["pending", "confirmed", "rescheduled"];

function dateValue(value?: string): number {
  if (!value) return 0;
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value.trim());
  if (!match) return 0;
  const [, dd, mm, yyyy] = match;
  return new Date(Number(yyyy), Number(mm) - 1, Number(dd)).getTime();
}

function todayKey(): string {
  const d = new Date();
  const day = String(d.getDate()).padStart(2, "0");
  const month = String(d.getMonth() + 1).padStart(2, "0");
  return `${day}-${month}-${d.getFullYear()}`;
}

export function useAppointments() {
  const { user, isLoading: authLoading } = useAuth();
  const userId = user?._id;
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // True once the backend has returned data for the *current* user. It is reset
  // when the user changes so a full-screen loader (never another patient's
  // data) is shown while the fresh list is fetched.
  const hasLoaded = useRef(false);
  // Guards against a stale in-flight response for a *previous* user resolving
  // after login switched (would otherwise leak one patient's data to another).
  const activeUserIdRef = useRef<string | undefined>(userId);
  // Aborts the in-flight appointments fetch on unmount / user switch so a
  // stale response can never overwrite the new user's list — and the abort
  // stays silent (CANCELLED) instead of showing a timeout error.
  const abortRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    if (authLoading) return;
    const requestUserId = userId;
    if (!requestUserId) {
      abortRef.current?.abort();
      setAppointments([]);
      setError("");
      hasLoaded.current = false;
      setLoading(false);
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    // Full-screen loading only for the very first fetch. Background refreshes
    // (pull-to-refresh, focus re-fetch) keep the existing list on screen while
    // they run instead of flashing the spinner.
    if (!hasLoaded.current) setLoading(true);
    try {
      const res = await appointmentService.getUserAppointments(requestUserId, {
        signal: controller.signal,
      });
      if (
        activeUserIdRef.current !== requestUserId ||
        controller.signal.aborted
      )
        return;
      // The backend key is intentionally the misspelled `appoinmtent`.
      const list = res.appoinmtent || [];
      hasLoaded.current = true;
      setAppointments(list);
      setError("");
    } catch (err) {
      if (
        activeUserIdRef.current !== requestUserId ||
        controller.signal.aborted ||
        isCancelledError(err)
      )
        return;
      // When a background refresh fails we prefer keeping the last good data;
      // the error screen is only shown when nothing has loaded yet.
      if (!hasLoaded.current) {
        setAppointments([]);
        setError(toErrorMessage(err, "Unable to load your appointments."));
      }
    } finally {
      if (
        activeUserIdRef.current === requestUserId &&
        !controller.signal.aborted
      )
        setLoading(false);
    }
  }, [userId, authLoading]);

  useEffect(() => {
    // When the logged-in user changes (login/logout/switch account) the old
    // user's appointments are cleared immediately so they are never visible to
    // someone else.
    activeUserIdRef.current = userId;
    hasLoaded.current = false;
    setAppointments([]);
    setError("");
    setLoading(true);
    load();
    return () => {
      abortRef.current?.abort();
    };
  }, [load, userId]);

  // Real-time cross-portal sync: automatically refresh when an appointment or queue updates
  useEffect(() => {
    if (!userId) return;

    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const triggerRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        load();
      }, 300);
    };

    const unsubscribeAppt = subscribeToAppointmentSync((payload) => {
      if (!payload.userId || String(payload.userId) === String(userId)) {
        triggerRefresh();
      }
    });

    const unsubscribeQueue = subscribeToQueueSync((payload) => {
      if (!payload.userId || String(payload.userId) === String(userId)) {
        triggerRefresh();
      }
    });

    // Lightweight polling fallback for serverless production (no persistent Socket.IO)
    const pollId = setInterval(() => {
      load();
    }, 25000);

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      clearInterval(pollId);
      unsubscribeAppt();
      unsubscribeQueue();
    };
  }, [load, userId]);

  // Accurate Asia/Kolkata IST date classification
  const getTodayIST = (): { dateStr: string; timestamp: number } => {
    try {
      const formatter = new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
      const parts = formatter.formatToParts(new Date());
      const day = parts.find((p) => p.type === "day")?.value || "01";
      const month = parts.find((p) => p.type === "month")?.value || "01";
      const year = parts.find((p) => p.type === "year")?.value || "2026";
      const dateStr = `${day}-${month}-${year}`;
      const timestamp = new Date(Number(year), Number(month) - 1, Number(day)).getTime();
      return { dateStr, timestamp };
    } catch {
      const d = new Date();
      const day = String(d.getDate()).padStart(2, "0");
      const month = String(d.getMonth() + 1).padStart(2, "0");
      const dateStr = `${day}-${month}-${d.getFullYear()}`;
      const timestamp = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
      return { dateStr, timestamp };
    }
  };

  const { dateStr: todayStr, timestamp: todayStartMs } = getTodayIST();

  const today = appointments
    .filter(
      (appointment) =>
        UPCOMING_STATUSES.includes(appointment.status) &&
        appointment.slotDate === todayStr,
    )
    .sort((a, b) => (a.slotTime || "").localeCompare(b.slotTime || ""));

  const todayAll = appointments
    .filter((appointment) => appointment.slotDate === todayStr)
    .sort((a, b) => (a.slotTime || "").localeCompare(b.slotTime || ""));

  const todayCancelled = appointments
    .filter(
      (appointment) =>
        (appointment.status === "cancel" ||
          appointment.status === "rejected" ||
          appointment.status === "missed") &&
        appointment.slotDate === todayStr,
    )
    .sort((a, b) => (a.slotTime || "").localeCompare(b.slotTime || ""));

  // Strictly FUTURE active appointments (slotDate > today in IST)
  const upcoming = appointments
    .filter((appointment) => {
      if (!UPCOMING_STATUSES.includes(appointment.status)) return false;
      const aptTime = dateValue(appointment.slotDate);
      return aptTime > todayStartMs;
    })
    .sort((a, b) => dateValue(a.slotDate) - dateValue(b.slotDate));

  // Completed or historical concluded visits: explicitly marked completed OR historical date before today
  const completed = appointments
    .filter((appointment) => {
      if (appointment.status === "completed") return true;
      if (
        appointment.status === "cancel" ||
        appointment.status === "rejected" ||
        appointment.status === "missed"
      )
        return false;
      const aptTime = dateValue(appointment.slotDate);
      return aptTime > 0 && aptTime < todayStartMs;
    })
    .sort((a, b) => dateValue(b.slotDate) - dateValue(a.slotDate));

  const cancelled = appointments
    .filter(
      (appointment) =>
        appointment.status === "cancel" ||
        appointment.status === "rejected" ||
        appointment.status === "missed",
    )
    .sort((a, b) => dateValue(b.slotDate) - dateValue(a.slotDate));

  const past = appointments
    .filter((appointment) => {
      const aptTime = dateValue(appointment.slotDate);
      return !UPCOMING_STATUSES.includes(appointment.status) || (aptTime > 0 && aptTime < todayStartMs);
    })
    .sort((a, b) => dateValue(b.slotDate) - dateValue(a.slotDate));

  return {
    appointments,
    upcoming,
    today,
    todayAll,
    todayCancelled,
    completed,
    cancelled,
    past,
    loading,
    error,
    refetch: load,
  };
}
