import { isDeviceOnline } from "@/hooks/use-network";
import { t } from "@/lib/i18n";
/**
 * HealPoint - Book Appointment (Production Premium Flow).
 *
 * Doctor -> Date -> Time Slot (Sessions & Live Availability) -> Details -> Confirm -> Payment.
 *
 * Powered by real backend scheduling APIs with atomic double-booking protection,
 * live slot synchronization, honest leave date detection, and seamless Razorpay handoff.
 */
import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { ErrorState } from "@/components/ui/ErrorState";
import { FormMessage } from "@/components/ui/FormMessage";
import { Loading } from "@/components/ui/Loading";
import {
  Palette,
  Radius,
  Shadows,
  Spacing,
  Typography,
} from "@/constants/theme";
import { useAuth } from "@/hooks/use-auth";
import {
  dateLabel,
  formatDDMMYYYY,
  formatDoctorName,
  formatINR,
  isDatePastIST,
  isDateTodayIST,
  isSlotPassedIST,
  parseSlotToMinutes,
  stripDoctorTitle,
  toDDMMYYYY,
  weekdayLabel,
} from "@/lib/format";
import {
  doctorHospital,
  doctorHospitalName,
  doctorHospitalPhone,
} from "@/lib/doctor";
import { getDoctorImage } from "@/lib/image";
import { isRazorpayCheckoutAvailable } from "@/lib/razorpay";
import { isValidIndianPhone } from "@/lib/validation";
import { ApiClientError, toErrorMessage } from "@/services/api";
import * as appointmentService from "@/services/appointments";
import { getDoctorDetails } from "@/services/doctors";
import * as familyService from "@/services/family";
import * as subscriptionService from "@/services/subscriptions";
import * as clinicalReferralService from "@/services/clinical-referral";
import type {
  AppointmentBilling,
  ConsultationType,
  Doctor,
  FamilyMember,
  FamilyRelationship,
  PaymentMethod,
  UserSubscriptionEntitlement,
} from "@/types";

const STEPS = ["Date", "Time", "Confirm"] as const;
type StepKey = (typeof STEPS)[number];

function parseHourFromSlot(slot: string): number {
  const match = slot.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!match) return 9;
  let hour = Number(match[1]);
  const meridiem = match[3].toUpperCase();
  if (meridiem === "PM" && hour !== 12) hour += 12;
  if (meridiem === "AM" && hour === 12) hour = 0;
  return hour;
}

function categorizeSlots(slots: string[]) {
  const morning: string[] = [];
  const afternoon: string[] = [];
  const evening: string[] = [];

  slots.forEach((slot) => {
    const h = parseHourFromSlot(slot);
    if (h < 12) morning.push(slot);
    else if (h < 16) afternoon.push(slot);
    else evening.push(slot);
  });

  return { morning, afternoon, evening };
}

function BookingConfirmationView({
  doctor,
  specialtyLabel,
  hospitalName,
  selectedDateStr,
  selectedSlot,
  consultationType,
  patientName,
  patientRelationship,
  billing,
  paymentMethod = "cash",
  successAppointmentId,
  successReference,
  successStatus = "pending",
  onViewPass,
  onViewDetails,
  onGoToAppointments,
  onGoHome,
}: {
  doctor: Doctor;
  specialtyLabel: string;
  hospitalName: string;
  selectedDateStr: string;
  selectedSlot: string;
  consultationType: ConsultationType;
  patientName?: string;
  patientRelationship?: string;
  billing?: AppointmentBilling | null;
  paymentMethod?: PaymentMethod;
  successAppointmentId: string;
  successReference: string;
  successStatus?: string;
  onViewPass: () => void;
  onViewDetails: () => void;
  onGoToAppointments: () => void;
  onGoHome: () => void;
}) {
  const scale = useRef(new Animated.Value(0.4)).current;
  const pulse = useRef(new Animated.Value(0.9)).current;
  const pulseOp = useRef(new Animated.Value(0.55)).current;
  const contentFade = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.spring(scale, {
      toValue: 1,
      friction: 5,
      tension: 70,
      useNativeDriver: true,
    }).start();

    const loop = Animated.loop(
      Animated.sequence([
        Animated.parallel([
          Animated.timing(pulse, {
            toValue: 1.35,
            duration: 1500,
            useNativeDriver: true,
          }),
          Animated.timing(pulseOp, {
            toValue: 0,
            duration: 1500,
            useNativeDriver: true,
          }),
        ]),
        Animated.parallel([
          Animated.timing(pulse, {
            toValue: 0.9,
            duration: 0,
            useNativeDriver: true,
          }),
          Animated.timing(pulseOp, {
            toValue: 0.5,
            duration: 0,
            useNativeDriver: true,
          }),
        ]),
      ]),
    );
    loop.start();

    Animated.timing(contentFade, {
      toValue: 1,
      duration: 350,
      delay: 150,
      useNativeDriver: true,
    }).start();

    return () => loop.stop();
  }, [scale, pulse, pulseOp, contentFade]);

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <ScrollView
        contentContainerStyle={styles.confirmContainer}
        showsVerticalScrollIndicator={false}
      >
        {/* Ambient Success Shield with spring scale and expanding pulse */}
        <View style={styles.confirmIconWrap}>
          <Animated.View
            style={[
              styles.confirmPulseRing,
              {
                transform: [{ scale: pulse }],
                opacity: pulseOp,
              },
            ]}
          />
          <Animated.View
            style={[
              styles.confirmIconCircle,
              {
                transform: [{ scale }],
              },
            ]}
          >
            <Ionicons name="shield-checkmark" size={46} color={Palette.white} />
          </Animated.View>
        </View>

        <Animated.View
          style={{
            width: "100%",
            alignItems: "center",
            opacity: contentFade,
            transform: [
              {
                translateY: contentFade.interpolate({
                  inputRange: [0, 1],
                  outputRange: [16, 0],
                }),
              },
            ],
          }}
        >
          <Text style={styles.confirmTitle}>
            {String(successStatus).toLowerCase() === "confirmed"
              ? "Appointment Confirmed"
              : "Booking Request Received"}
          </Text>
          <Text style={styles.confirmSubtitle}>
            {String(successStatus).toLowerCase() === "confirmed"
              ? "Your appointment has been confirmed and added to the clinic schedule."
              : "Your appointment request has been sent to the clinic schedule and is pending confirmation."}
          </Text>

          {/* Reference Badge */}
          <View style={styles.referenceBadgeWrap}>
            <Text style={styles.referenceLabel}>Booking Reference ID</Text>
            <Text style={styles.referenceValue}>
              {successReference || successAppointmentId}
            </Text>
          </View>

          {/* Full Summary Card */}
          <Card padded style={styles.confirmCard}>
            {patientName ? (
              <ConfirmRow
                icon="person-circle"
                label="Patient"
                value={`${patientName}${patientRelationship ? ` (${patientRelationship})` : ""}`}
              />
            ) : null}
            <ConfirmRow
              icon="person"
              label="Attending Doctor"
              value={formatDoctorName(doctor.name)}
            />
            <ConfirmRow
              icon="medkit"
              label="Department"
              value={specialtyLabel}
            />
            <ConfirmRow
              icon="business"
              label="Hospital / Clinic"
              value={hospitalName}
            />
            <ConfirmRow
              icon="calendar"
              label="Date"
              value={formatDDMMYYYY(selectedDateStr)}
            />
            <ConfirmRow icon="time" label="Time Slot" value={selectedSlot} />
            <ConfirmRow
              icon={consultationType === "video" ? "videocam" : "medical"}
              label="Consultation"
              value={
                consultationType === "video"
                  ? "Online Video Consultation"
                  : "In-Person Clinic Visit"
              }
            />
            <ConfirmRow
              icon="wallet"
              label="Consultation Fee"
              value={formatINR(billing?.consultationFee ?? doctor.fees)}
            />
            {billing?.subscriptionBenefit && billing.subscriptionBenefit > 0 ? (
              <ConfirmRow
                icon="checkmark-circle"
                label={`${billing.planName || "Plan"} Benefit`}
                value={`-${formatINR(billing.subscriptionBenefit)}`}
              />
            ) : null}
            {billing?.serviceFee && billing.serviceFee > 0 ? (
              <ConfirmRow
                icon="receipt"
                label="Service Fee"
                value={formatINR(billing.serviceFee)}
              />
            ) : null}
            <ConfirmRow
              icon="cash"
              label="Total Payable"
              value={
                billing?.totalAmount === 0
                  ? "₹0 (Covered by Plan)"
                  : formatINR(billing?.totalAmount ?? doctor.fees)
              }
            />
            <ConfirmRow
              icon="information-circle"
              label="Status"
              value={
                String(successStatus).toLowerCase() === "confirmed"
                  ? "Confirmed"
                  : "Pending Confirmation"
              }
            />
            <ConfirmRow
              icon="card"
              label="Payment Mode"
              value={
                billing?.totalAmount === 0
                  ? `Covered by ${billing.planName || "Subscription"} Plan`
                  : paymentMethod === "online"
                    ? "Paid Online (Razorpay)"
                    : "Pay at Clinic (Cash / UPI on arrival)"
              }
            />
          </Card>

          {/* Actions */}
          <View style={styles.confirmActions}>
            <Button
              title="View Digital Hospital Pass"
              variant="primary"
              icon="card-outline"
              onPress={onViewPass}
            />
            <Button
              title="View Appointment Details"
              variant="outline"
              icon="document-text-outline"
              onPress={onViewDetails}
            />
            <Button
              title="Go to My Appointments"
              variant="ghost"
              icon="calendar-outline"
              onPress={onGoToAppointments}
            />
            <Button title="Return to Home" variant="ghost" onPress={onGoHome} />
          </View>
        </Animated.View>
      </ScrollView>
    </SafeAreaView>
  );
}

export default function BookingScreen() {
  const router = useRouter();
  const {
    doctorId,
    type,
    mode,
    memberId,
    hospitalId,
    previousAppointmentId,
    source,
    referralId,
  } = useLocalSearchParams<{
    doctorId?: string;
    type?: string;
    mode?: string;
    memberId?: string;
    hospitalId?: string;
    previousAppointmentId?: string;
    source?: string;
    referralId?: string;
  }>();
  const { user } = useAuth();

  const requestedType: ConsultationType | null =
    type === "video" || type === "clinic" ? type : null;
  const requestedMode =
    mode === "instant" ? ("instant" as const) : ("scheduled" as const);

  const [doctor, setDoctor] = useState<Doctor | null>(null);
  const [loadingDoctor, setLoadingDoctor] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [familyMembers, setFamilyMembers] = useState<FamilyMember[]>([]);
  const [selectedPatientType, setSelectedPatientType] = useState<
    "self" | "family"
  >(memberId ? "family" : "self");
  const [selectedFamilyMemberId, setSelectedFamilyMemberId] = useState<string>(
    memberId || "",
  );

  useEffect(() => {
    if (!user?._id) return;
    familyService
      .getFamilyMembers(user._id)
      .then((list) => {
        setFamilyMembers(list);
        if (memberId && list.some((m) => m._id === memberId)) {
          setSelectedPatientType("family");
          setSelectedFamilyMemberId(memberId);
        }
      })
      .catch(() => {});
  }, [user?._id, memberId]);

  const selectedMember = useMemo(() => {
    if (selectedPatientType === "self") return null;
    return familyMembers.find((m) => m._id === selectedFamilyMemberId) || null;
  }, [selectedPatientType, selectedFamilyMemberId, familyMembers]);

  const patientName = selectedMember
    ? selectedMember.name
    : user?.name || "Patient";
  const patientRelationship: FamilyRelationship = selectedMember
    ? selectedMember.relationship
    : "Self";
  const activePhone = (selectedMember?.phone || user?.phone || "").trim();

  const [selectedDate, setSelectedDate] = useState<Date>(new Date());
  const [showFullCalendar, setShowFullCalendar] = useState<boolean>(false);
  const [calendarViewDate, setCalendarViewDate] = useState<Date>(() => new Date());

  const calendarDays = useMemo(() => {
    const year = calendarViewDate.getFullYear();
    const month = calendarViewDate.getMonth();
    const firstDay = new Date(year, month, 1);
    const startingDayOfWeek = firstDay.getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const matrix: Array<{ day: number; date: Date | null }> = [];
    for (let i = 0; i < startingDayOfWeek; i++) {
      matrix.push({ day: 0, date: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const date = new Date(year, month, d);
      matrix.push({ day: d, date });
    }
    return matrix;
  }, [calendarViewDate]);

  const isCurrentMonth = useMemo(() => {
    const now = new Date();
    return (
      calendarViewDate.getFullYear() === now.getFullYear() &&
      calendarViewDate.getMonth() === now.getMonth()
    );
  }, [calendarViewDate]);

  const handlePrevMonth = () => {
    if (isCurrentMonth) return;
    setCalendarViewDate(
      (prev) => new Date(prev.getFullYear(), prev.getMonth() - 1, 1),
    );
  };

  const handleNextMonth = () => {
    setCalendarViewDate(
      (prev) => new Date(prev.getFullYear(), prev.getMonth() + 1, 1),
    );
  };

  const MAX_ADVANCE_BOOKING_DAYS = 90;

  const isDateInPast = (d: Date | null) => {
    if (!d || !(d instanceof Date) || isNaN(d.getTime())) return true;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const target = new Date(d);
    target.setHours(0, 0, 0, 0);
    return target < today;
  };

  const isDateBeyondAdvanceLimit = (d: Date | null) => {
    if (!d || !(d instanceof Date) || isNaN(d.getTime())) return true;
    const maxDate = new Date();
    maxDate.setHours(0, 0, 0, 0);
    maxDate.setDate(maxDate.getDate() + MAX_ADVANCE_BOOKING_DAYS);
    const target = new Date(d);
    target.setHours(0, 0, 0, 0);
    return target > maxDate;
  };
  const [availableSlots, setAvailableSlots] = useState<string[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [slotsError, setSlotsError] = useState("");
  const [selectedSlot, setSelectedSlot] = useState("");
  const [smartSuggestions, setSmartSuggestions] = useState<Array<{ date: string; dayName: string; availableCount: number; sampleSlots: string[] }>>([]);
  const [waitlistJoining, setWaitlistJoining] = useState<boolean>(false);
  const [waitlistMessage, setWaitlistMessage] = useState<string>("");

  const [consultationType, setConsultationType] = useState<ConsultationType>(
    requestedType ?? "clinic",
  );
  const consultationMode = requestedMode;
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    requestedType === "video" ? "online" : "cash",
  );
  const [entitlement, setEntitlement] =
    useState<UserSubscriptionEntitlement | null>(null);
  const [billingBreakdown, setBillingBreakdown] =
    useState<AppointmentBilling | null>(null);
  const [calculatingCost, setCalculatingCost] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [bookingError, setBookingError] = useState("");
  const [successAppointmentId, setSuccessAppointmentId] = useState("");
  const [successReference, setSuccessReference] = useState("");
  const [successStatus, setSuccessStatus] = useState("pending");

  useEffect(() => {
    let active = true;
    subscriptionService
      .getPatientSubscriptionEntitlement()
      .then((ent) => {
        if (!active) return;
        setEntitlement(ent);
        if (requestedType === "video" && !ent.isEligibleForVideoConsultation) {
          setConsultationType("clinic");
          setPaymentMethod("cash");
          router.push({
            pathname: "/(drawer)/subscription",
            params: { notice: ent.code || "subscription_required" },
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [requestedType, router]);

  // Real-time server-side appointment cost calculation (Single source of truth)
  useEffect(() => {
    if (!doctorId) return;
    let active = true;
    setCalculatingCost(true);
    appointmentService
      .calculateAppointmentCost({
        doctorId,
        consultationType,
        patientRelationship,
        familyMemberId: selectedMember ? selectedMember._id : undefined,
      })
      .then((res) => {
        if (!active) return;
        if (res.success && res.billing) {
          setBillingBreakdown(res.billing);
        }
      })
      .catch(() => {
        if (!active) return;
        // Graceful fallback to doctor's base fee
        if (doctor) {
          const baseFee = Number(doctor.fees) || 0;
          setBillingBreakdown({
            consultationFee: baseFee,
            subtotal: baseFee,
            totalAmount: baseFee,
            currency: "INR",
            planApplied: "free",
            planName: "Free",
            breakdown: [
              {
                key: "consultation_fee",
                label:
                  consultationType === "video"
                    ? "Online Consultation Fee"
                    : "Doctor Consultation Fee",
                amount: baseFee,
                type: "fee",
              },
              {
                key: "total",
                label: "Total Payable",
                amount: baseFee,
                type: "total",
              },
            ],
          });
        }
      })
      .finally(() => {
        if (active) setCalculatingCost(false);
      });

    return () => {
      active = false;
    };
  }, [doctorId, consultationType, patientRelationship, selectedMember, doctor]);

  const handleSelectVideoConsultation = async () => {
    try {
      const ent =
        entitlement ||
        (await subscriptionService.getPatientSubscriptionEntitlement());
      setEntitlement(ent);
      if (!ent.isEligibleForVideoConsultation) {
        Alert.alert(
          "Subscription Required",
          "Subscription Required – Please subscribe to continue with video consultation.",
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "View Plans",
              onPress: () => {
                router.push({
                  pathname: "/(drawer)/subscription",
                  params: {
                    notice: ent.code || "subscription_required",
                    returnDoctorId: String(doctorId),
                  },
                });
              },
            },
          ],
        );
        return;
      }
      setConsultationType("video");
      setPaymentMethod("online");
    } catch {
      Alert.alert(
        "Subscription Required",
        "Subscription Required – Please subscribe to continue with video consultation.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "View Plans",
            onPress: () => {
              router.push({
                pathname: "/(drawer)/subscription",
                params: {
                  notice: "subscription_required",
                  returnDoctorId: String(doctorId),
                },
              });
            },
          },
        ],
      );
    }
  };

  const phoneValid = isValidIndianPhone(activePhone || user?.phone || "");
  const onlineAvailable = isRazorpayCheckoutAvailable();

  // Next 7 days starting from today
  const days = useMemo(() => {
    const list: Date[] = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    for (let i = 0; i < 7; i += 1) {
      const date = new Date(today);
      date.setDate(today.getDate() + i);
      list.push(date);
    }
    return list;
  }, []);

  // Load doctor details
  useEffect(() => {
    let active = true;
    if (!doctorId) return;
    setLoadingDoctor(true);
    getDoctorDetails(doctorId)
      .then((res) => {
        if (!active) return;
        setDoctor(res.doctor);
      })
      .catch((err) => {
        if (active)
          setLoadError(toErrorMessage(err, "Unable to load doctor details."));
      })
      .finally(() => {
        if (active) setLoadingDoctor(false);
      });
    return () => {
      active = false;
    };
  }, [doctorId]);

  // Fetch real available slots when date or doctor changes
  useEffect(() => {
    let active = true;
    if (!doctorId) return;
    setSlotsLoading(true);
    setSlotsError("");
    setSelectedSlot("");

    const dateStr = toDDMMYYYY(selectedDate);
    appointmentService
      .getAvailableSlots(doctorId, dateStr)
      .then((res) => {
        if (!active) return;
        const slots = res.availableSlots || [];
        setAvailableSlots(slots);
        const futureSlots = isDateTodayIST(selectedDate)
          ? slots.filter((s: string) => !isSlotPassedIST(selectedDate, s))
          : slots;
        if (futureSlots.length > 0) {
          setSelectedSlot(futureSlots[0]);
          setSmartSuggestions([]);
        } else {
          // Fetch Part 18 Smart Slot Suggestions
          appointmentService
            .getSmartSlotSuggestions(doctorId, dateStr)
            .then((sRes) => {
              if (active && sRes?.alternativeSuggestions) {
                setSmartSuggestions(sRes.alternativeSuggestions);
              }
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        if (active) {
          setAvailableSlots([]);
          setSlotsError(toErrorMessage(err, "Unable to load available slots."));
        }
      })
      .finally(() => {
        if (active) setSlotsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [doctorId, selectedDate]);


  const selectedDateStr = toDDMMYYYY(selectedDate);
  const isLeaveDate = Boolean(doctor?.leaveDates?.includes(selectedDateStr));
  const isPastDate = isDatePastIST(selectedDate);
  const isTodayDate = isDateTodayIST(selectedDate);

  const handleJoinWaitlist = async () => {
    if (!doctorId || waitlistJoining) return;
    if (isPastDate) {
      setWaitlistMessage("Cannot join waitlist for past dates.");
      return;
    }
    setWaitlistJoining(true);
    setWaitlistMessage("");
    try {
      const res = await appointmentService.registerAppointmentWaitlist({
        doctorId,
        preferredDate: selectedDateStr,
        preferredTimeSlot: "any",
      });
      const msg = res?.message || "Successfully registered on priority waitlist! You will be notified instantly when a slot opens.";
      setWaitlistMessage(msg.startsWith("✓") ? msg : `✓ ${msg}`);
    } catch (err: any) {
      const serverMsg = err?.serverMessage || err?.response?.data?.message || err?.message || "Could not register on waitlist";
      setWaitlistMessage(serverMsg);
    } finally {
      setWaitlistJoining(false);
    }
  };

  const visibleSlots = useMemo(() => {
    if (isPastDate) return [];
    if (isTodayDate) {
      return availableSlots.filter((slot) => !isSlotPassedIST(selectedDate, slot));
    }
    return availableSlots;
  }, [availableSlots, selectedDate, isPastDate, isTodayDate]);

  const { morning, afternoon, evening } = useMemo(
    () => categorizeSlots(visibleSlots),
    [visibleSlots],
  );

  const confirmBooking = async () => {
    setBookingError("");
    if (!doctor || !doctorId) return;

    if (!doctor.available) {
      setBookingError("This doctor is currently not accepting appointments.");
      return;
    }
    if (isLeaveDate) {
      setBookingError(
        "The doctor is on leave on this date. Please choose another date.",
      );
      return;
    }
    if (isPastDate) {
      setBookingError(
        "Cannot book appointments for past dates. Please select today or a future date.",
      );
      return;
    }
    if (isTodayDate && isSlotPassedIST(selectedDate, selectedSlot)) {
      setBookingError(
        "Selected time slot has already passed for today. Please select a future slot.",
      );
      return;
    }
    if (!selectedSlot) {
      setBookingError("Please select an available time slot.");
      return;
    }
    if (!phoneValid) {
      setBookingError(
        "Please add a valid phone number to your profile before booking.",
      );
      return;
    }

    if (
      consultationType === "video" &&
      entitlement &&
      !entitlement.isEligibleForVideoConsultation
    ) {
      Alert.alert(
        "Subscription Required",
        "Please subscribe to an eligible plan to access video consultations.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "View Plans",
            onPress: () => {
              router.push({
                pathname: "/(drawer)/subscription",
                params: { notice: entitlement.code || "subscription_required" },
              });
            },
          },
        ],
      );
      return;
    }

    if (!isDeviceOnline()) {
      Alert.alert(
        t("offline.bannerTitle", "Offline Mode"),
        t("offline.actionBlocked", "Internet connection required to book appointments or process payments."),
        [{ text: t("btn.close", "OK") }]
      );
      return;
    }

    setSubmitting(true);
    try {
      const doctorHospitalId =
        doctorHospital(doctor)?._id ||
        (typeof doctor.hospitalId === "string" ? doctor.hospitalId : undefined);
      const res = await appointmentService.bookAppointment({
        doctorId,
        hospitalId: doctorHospitalId,
        slotDate: selectedDateStr,
        slotTime: selectedSlot,
        paymentMethod,
        consultationType,
        consultationMode:
          consultationType === "video" ? consultationMode : "scheduled",
        familyMemberId: selectedMember ? selectedMember._id : undefined,
        patientName,
        patientRelationship,
        patientPhone: activePhone,
        patientGender: selectedMember?.gender || user?.gender,
        patientDob: selectedMember?.dob || user?.dob,
        originalAppointmentId: previousAppointmentId || undefined,
      });

      const booked = res.appointment as unknown as
        | {
            _id?: string;
            appointmentId?: string;
            displayAppointmentId?: string;
          }
        | undefined;
      const bookedId = String(booked?._id || "");

      const bookedAmount = Number(res.appointment?.amount);
      const isAlreadyPaid =
        res.appointment?.payment === true ||
        bookedAmount === 0 ||
        res.appointment?.paymentStatus === "paid";

      // For online payment with pending amount > 0, route immediately to the secure Razorpay payment flow
      if (paymentMethod === "online" && !isAlreadyPaid) {
        if (!bookedId) {
          setBookingError(
            'Your appointment was created. Please locate it under "My Appointments" to complete payment.',
          );
        } else {
          router.replace({
            pathname: "/payment/[appointmentId]",
            params: { appointmentId: bookedId },
          });
        }
        return;
      }

      setSuccessAppointmentId(bookedId);
      setSuccessReference(
        String(
          booked?.appointmentId || booked?.displayAppointmentId || bookedId,
        ),
      );
      const bookedAny = booked as { status?: string; bookingStatus?: string } | undefined;
      setSuccessStatus(
        String(bookedAny?.status || bookedAny?.bookingStatus || "pending"),
      );

      // Atomically link referral with newly scheduled appointment
      if (referralId && bookedId) {
        clinicalReferralService
          .linkReferralAppointment(referralId, { appointmentId: bookedId })
          .catch((err) => {
            console.error("[BookingScreen] Failed to link referral:", err);
          });
      }
    } catch (err: any) {
      const rawCode = err?.raw?.code;
      if (
        rawCode === "subscription_required" ||
        rawCode === "quota_exhausted"
      ) {
        router.push({
          pathname: "/(drawer)/subscription",
          params: { notice: rawCode },
        });
        return;
      }

      const message = toErrorMessage(err, "Booking failed. Please try again.");
      const serverMessage =
        err instanceof ApiClientError ? err.serverMessage || "" : "";
      setBookingError(
        /online payment|payment order|razorpay/i.test(serverMessage)
          ? serverMessage
          : message,
      );

      // If slot conflict occurs, immediately refresh the real available slots
      if (
        /just booked|already booked|already taken|unavailable|409/i.test(
          message,
        )
      ) {
        try {
          const fresh = await appointmentService.getAvailableSlots(
            doctorId,
            selectedDateStr,
          );
          setAvailableSlots(fresh.availableSlots || []);
          setSelectedSlot(fresh.availableSlots?.[0] || "");
        } catch {
          // preserve current state on network error
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (loadingDoctor) {
    return (
      <SafeAreaView style={styles.safe}>
        <Loading label="Loading appointment details..." />
      </SafeAreaView>
    );
  }

  const isDoctorUnavailable =
    !doctor || doctor.isActive === false || doctor.available === false;

  if (loadError || isDoctorUnavailable) {
    const docName = doctor?.name
      ? formatDoctorName(doctor.name)
      : "The selected doctor";
    const dept =
      doctor?.speciality ||
      doctor?.specialization ||
      doctor?.department ||
      "this specialty";

    return (
      <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
        <View style={styles.unavailableContainer}>
          <View style={styles.unavailableIconCircle}>
            <Ionicons name="person-remove-outline" size={38} color="#D97706" />
          </View>
          <Text style={styles.unavailableTitle}>
            Doctor is currently unavailable
          </Text>
          <Text style={styles.unavailableMessage}>
            {doctor
              ? `${docName} is currently not accepting new appointments. You can view other available specialists in ${dept} or explore affiliated hospitals.`
              : loadError || "Doctor profile not found."}
          </Text>

          <View style={styles.unavailableActions}>
            <Button
              title="View Available Doctors"
              variant="primary"
              icon="search"
              onPress={() => router.push("/(drawer)/doctors" as never)}
            />
            {doctor?.hospitalId ? (
              <Button
                title="View Hospital Doctors"
                variant="outline"
                icon="business-outline"
                onPress={() => {
                  const targetHospitalId =
                    doctorHospital(doctor)?._id ||
                    (typeof doctor.hospitalId === "string"
                      ? doctor.hospitalId
                      : "");
                  if (targetHospitalId) {
                    router.push({
                      pathname: "/hospital/[id]",
                      params: { id: String(targetHospitalId) },
                    });
                  }
                }}
              />
            ) : null}
            <Button
              title="Return to Home"
              variant="ghost"
              onPress={() => router.push("/(drawer)" as never)}
            />
          </View>
        </View>
      </SafeAreaView>
    );
  }

  const consultationTypes = doctor.consultationTypes || ["clinic"];
  const specialtyLabel =
    doctor.speciality ||
    doctor.specialization ||
    doctor.department ||
    "General Physician";
  const hospitalName = doctorHospitalName(doctor);
  const hospitalPhone = doctorHospitalPhone(doctor);

  const stepStatus = (step: StepKey): "done" | "active" | "pending" => {
    if (step === "Date") return "done";
    if (step === "Time") return selectedSlot ? "done" : "active";
    return selectedSlot ? "active" : "pending";
  };

  // -------------------------------------------------------------
  // Confirmation Screen (Pay at Clinic / Booked Successfully)
  // -------------------------------------------------------------
  if (successAppointmentId && doctor) {
    return (
      <BookingConfirmationView
        doctor={doctor}
        specialtyLabel={specialtyLabel}
        hospitalName={hospitalName}
        selectedDateStr={selectedDateStr}
        selectedSlot={selectedSlot}
        consultationType={consultationType}
        patientName={patientName}
        patientRelationship={patientRelationship}
        billing={billingBreakdown}
        paymentMethod={paymentMethod}
        successAppointmentId={successAppointmentId}
        successReference={successReference}
        successStatus={successStatus}
        onViewPass={() =>
          router.replace({
            pathname: "/appointment/pass/[id]" as any,
            params: { id: successAppointmentId },
          })
        }
        onViewDetails={() =>
          router.replace({
            pathname: "/appointment/[id]",
            params: { id: successAppointmentId },
          })
        }
        onGoToAppointments={() => router.replace("/(drawer)/appointments")}
        onGoHome={() => router.replace("/(drawer)")}
      />
    );
  }

  // -------------------------------------------------------------
  // Main Booking Stepper & Picker Flow
  // -------------------------------------------------------------
  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <ScrollView
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close"
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace("/doctors")
            }
            style={({ pressed }) => [
              styles.iconButton,
              pressed && styles.pressed,
            ]}
            hitSlop={8}
          >
            <Ionicons name="close" size={24} color={Palette.text} />
          </Pressable>
          <View style={styles.headerTitles}>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {source === "rebook" ? "Repeat Consultation" : "Book Appointment"}
            </Text>
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              {source === "rebook"
                ? `Re-booking care with Dr. ${stripDoctorTitle(doctor?.name || "Doctor")}`
                : `Reserve your visit with Dr. ${stripDoctorTitle(doctor?.name || "Doctor")}`}
            </Text>
          </View>
        </View>

        {referralId ? (
          <View style={styles.rebookBanner}>
            <View
              style={[
                styles.rebookBannerIconWrap,
                { backgroundColor: Palette.primaryLight },
              ]}
            >
              <Ionicons name="git-network" size={18} color={Palette.primary} />
            </View>
            <View style={styles.rebookBannerTexts}>
              <Text style={styles.rebookBannerTitle}>
                Specialist Referral Booking
              </Text>
              <Text style={styles.rebookBannerDesc}>
                This visit will be automatically linked with your clinical
                referral continuum.
              </Text>
            </View>
          </View>
        ) : null}

        {source === "rebook" && (
          <View style={styles.rebookBanner}>
            <View style={styles.rebookBannerIconWrap}>
              <Ionicons name="repeat" size={18} color={Palette.primary} />
            </View>
            <View style={styles.rebookBannerTexts}>
              <Text style={styles.rebookBannerTitle}>Smart Re-Booking</Text>
              <Text style={styles.rebookBannerDesc}>
                Care context prefilled for {patientName}. Please select a fresh
                date & slot.
              </Text>
            </View>
          </View>
        )}

        {/* Doctor Summary Banner */}
        <Card padded style={styles.doctorCard}>
          <Image
            source={{ uri: getDoctorImage(doctor) }}
            style={styles.doctorAvatar}
            contentFit="cover"
            transition={200}
          />
          <View style={styles.doctorInfo}>
            <View style={styles.doctorTitleRow}>
              <Text style={styles.doctorName} numberOfLines={1}>
                {formatDoctorName(doctor.name)}
              </Text>
              {doctor.verificationStatus === "Verified" ? (
                <Ionicons
                  name="shield-checkmark"
                  size={16}
                  color={Palette.primary}
                />
              ) : null}
            </View>
            <Text style={styles.doctorSpecialty} numberOfLines={1}>
              {specialtyLabel}
            </Text>
            <Text style={styles.doctorHospital} numberOfLines={1}>
              <Ionicons name="business" size={12} color={Palette.textMuted} />{" "}
              {hospitalName}
            </Text>
            {hospitalPhone ? (
              <Text style={styles.doctorHospital} numberOfLines={1}>
                <Ionicons name="call-outline" size={12} color={Palette.primary} />{" "}
                {hospitalPhone}
              </Text>
            ) : null}
            <View style={styles.doctorMetaRow}>
              <Text style={styles.doctorFee}>{formatINR(doctor.fees)}</Text>
              <Text style={styles.doctorFeeSub}>/ consultation</Text>
              {!doctor.available ? (
                <Badge label="Currently Unavailable" variant="warning" />
              ) : null}
            </View>
          </View>
        </Card>

        {/* Visual Progress Stepper */}
        <View style={styles.stepper}>
          {STEPS.map((step, index) => {
            const status = stepStatus(step);
            return (
              <View key={step} style={styles.stepWrap}>
                <View style={styles.stepItem}>
                  <View
                    style={[
                      styles.stepCircle,
                      status === "done" && styles.stepCircleDone,
                      status === "active" && styles.stepCircleActive,
                    ]}
                  >
                    {status === "done" ? (
                      <Ionicons
                        name="checkmark"
                        size={14}
                        color={Palette.white}
                      />
                    ) : (
                      <Text
                        style={[
                          styles.stepNumber,
                          status === "active" && styles.stepNumberActive,
                        ]}
                      >
                        {index + 1}
                      </Text>
                    )}
                  </View>
                  <Text
                    style={[
                      styles.stepLabel,
                      (status === "done" || status === "active") &&
                        styles.stepLabelActive,
                    ]}
                  >
                    {step}
                  </Text>
                </View>
                {index < STEPS.length - 1 ? (
                  <View
                    style={[
                      styles.stepLine,
                      status === "done" && styles.stepLineDone,
                    ]}
                  />
                ) : null}
              </View>
            );
          })}
        </View>

        {bookingError ? (
          <FormMessage type="error" message={bookingError} />
        ) : null}

        {/* ---------------- Step 1: Date ---------------- */}
        <Card padded style={styles.stepCard}>
          <View style={styles.stepHeading}>
            <View style={styles.stepNumberBadge}>
              <Text style={styles.stepNumberBadgeText}>1</Text>
            </View>
            <View style={styles.stepHeadingTextWrap}>
              <Text style={styles.stepTitle}>Select Date</Text>
              <Text style={styles.stepSubtitle}>
                Choose an appointment date from the upcoming week
              </Text>
            </View>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.dateRow}
            style={styles.dateScroll}
          >
            {days.map((date) => {
              const dateStr = toDDMMYYYY(date);
              const active = dateStr === selectedDateStr;
              const isToday = dateStr === toDDMMYYYY(new Date());
              const onLeave = Boolean(doctor.leaveDates?.includes(dateStr));

              return (
                <Pressable
                  key={dateStr}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => setSelectedDate(date)}
                  style={({ pressed }) => [
                    styles.dateTile,
                    active && styles.dateTileActive,
                    onLeave && styles.dateTileLeave,
                    pressed && !onLeave && styles.dateTilePressed,
                  ]}
                >
                  <Text
                    style={[
                      styles.dateWeekday,
                      active && styles.dateTextActive,
                      onLeave && styles.dateTextLeave,
                    ]}
                  >
                    {isToday ? "Today" : weekdayLabel(date)}
                  </Text>
                  <Text
                    style={[
                      styles.dateDay,
                      active && styles.dateTextActive,
                      onLeave && styles.dateTextLeave,
                    ]}
                  >
                    {date.getDate()}
                  </Text>
                  <Text
                    style={[
                      styles.dateMonth,
                      active && styles.dateTextActive,
                      onLeave && styles.dateTextLeave,
                    ]}
                  >
                    {dateLabel(date).split(" ")[1]}
                  </Text>
                  {onLeave ? (
                    <View style={styles.leaveBadge}>
                      <Text style={styles.leaveBadgeText}>Leave</Text>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </ScrollView>
        
          {/* Full Calendar View Toggle & Grid */}
          <View style={styles.calendarToggleContainer}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={showFullCalendar ? "Hide Full Calendar" : "View Full Calendar"}
              onPress={() => setShowFullCalendar((prev) => !prev)}
              style={({ pressed }) => [
                styles.calendarToggleBtn,
                showFullCalendar && styles.calendarToggleBtnActive,
                pressed && { opacity: 0.8 },
              ]}
            >
              <Ionicons
                name="calendar"
                size={16}
                color={showFullCalendar ? Palette.white : Palette.primary}
              />
              <Text
                style={[
                  styles.calendarToggleText,
                  showFullCalendar && styles.calendarToggleTextActive,
                ]}
              >
                {showFullCalendar ? "Hide Full Calendar" : "View Full Calendar"}
              </Text>
              <Ionicons
                name={showFullCalendar ? "chevron-up" : "chevron-down"}
                size={16}
                color={showFullCalendar ? Palette.white : Palette.primary}
              />
            </Pressable>
            {selectedDateStr ? (
              <Text style={styles.calendarSelectedHint}>
                Selected: <Text style={{ fontWeight: "700", color: Palette.primary }}>{formatDDMMYYYY(selectedDateStr)}</Text>
              </Text>
            ) : null}
          </View>

          {showFullCalendar ? (
            <View style={styles.fullCalendarBox}>
              <View style={styles.calHeaderRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Previous Month"
                  onPress={handlePrevMonth}
                  disabled={isCurrentMonth}
                  style={({ pressed }) => [
                    styles.calNavBtn,
                    isCurrentMonth && styles.calNavBtnDisabled,
                    pressed && !isCurrentMonth && { opacity: 0.7 },
                  ]}
                >
                  <Ionicons
                    name="chevron-back"
                    size={18}
                    color={isCurrentMonth ? Palette.border : Palette.text}
                  />
                </Pressable>
                <Text style={styles.calMonthTitle}>
                  {calendarViewDate.toLocaleString("en-US", {
                    month: "long",
                    year: "numeric",
                  })}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Next Month"
                  onPress={handleNextMonth}
                  style={({ pressed }) => [
                    styles.calNavBtn,
                    pressed && { opacity: 0.7 },
                  ]}
                >
                  <Ionicons
                    name="chevron-forward"
                    size={18}
                    color={Palette.text}
                  />
                </Pressable>
              </View>

              <View style={styles.calWeekdaysRow}>
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((dayName) => (
                  <Text key={dayName} style={styles.calWeekdayText}>
                    {dayName}
                  </Text>
                ))}
              </View>

              <View style={styles.calDaysGrid}>
                {calendarDays.map((cell, idx) => {
                  if (!cell.date) {
                    return (
                      <View
                        key={`empty-${idx}`}
                        style={styles.calDayCellEmpty}
                      />
                    );
                  }
                  const cellDateStr = toDDMMYYYY(cell.date);
                  const isSelected = cellDateStr === selectedDateStr;
                  const isPast = isDateInPast(cell.date);
                  const isBeyond = isDateBeyondAdvanceLimit(cell.date);
                  const isOnLeave = Boolean(
                    doctor?.leaveDates?.includes(cellDateStr),
                  );
                  const isToday = cellDateStr === toDDMMYYYY(new Date());
                  const isDisabled = isPast || isBeyond || isOnLeave;

                  return (
                    <Pressable
                      key={cellDateStr}
                      disabled={isDisabled}
                      onPress={() => setSelectedDate(cell.date!)}
                      style={({ pressed }) => [
                        styles.calDayCell,
                        isSelected && styles.calDayCellSelected,
                        (isPast || isBeyond) && styles.calDayCellDisabled,
                        isOnLeave && styles.calDayCellLeave,
                        isToday && !isSelected && styles.calDayCellToday,
                        pressed && !isDisabled && { opacity: 0.8 },
                      ]}
                    >
                      <Text
                        style={[
                          styles.calDayNumber,
                          isSelected && styles.calDayNumberSelected,
                          (isPast || isBeyond) && styles.calDayNumberDisabled,
                          isOnLeave && styles.calDayNumberLeave,
                          isToday && !isSelected && styles.calDayNumberToday,
                        ]}
                      >
                        {cell.day}
                      </Text>
                      {isOnLeave ? <View style={styles.calLeaveDot} /> : null}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}
</Card>

        {/* ---------------- Step 2: Time Slot ---------------- */}
        <Card padded style={styles.stepCard}>
          <View style={styles.stepHeading}>
            <View style={styles.stepNumberBadge}>
              <Text style={styles.stepNumberBadgeText}>2</Text>
            </View>
            <View style={styles.stepHeadingTextWrap}>
              <Text style={styles.stepTitle}>Select Time Slot</Text>
              <Text style={styles.stepSubtitle}>
                {visibleSlots.length > 0
                  ? `${visibleSlots.length} available slots for ${formatDDMMYYYY(selectedDateStr)}`
                  : isTodayDate
                    ? "No more appointment slots are available for today"
                    : isPastDate
                      ? "Past date selected"
                      : "Real-time doctor schedule"}
              </Text>
            </View>
          </View>

          {isLeaveDate ? (
            <FormMessage
              type="warning"
              message="The doctor is scheduled on leave on this date. Please select another date above."
            />
          ) : slotsLoading ? (
            <View style={styles.slotLoadingWrap}>
              <Loading fullScreen={false} label="Loading schedule..." />
            </View>
          ) : slotsError ? (
            <Text style={styles.slotsStateText}>{slotsError}</Text>
          ) : visibleSlots.length === 0 ? (
            <View style={styles.emptySlotsBox}>
              <Ionicons
                name="calendar-outline"
                size={36}
                color={Palette.textMuted}
              />
              <Text style={styles.emptySlotsTitle}>
                {isPastDate
                  ? "Past Date Selected"
                  : isTodayDate
                    ? "No More Slots Available Today"
                    : "No Available Slots for this Date"}
              </Text>
              <Text style={styles.emptySlotsText}>
                {isPastDate
                  ? "Cannot book appointments for past dates. Please select today or a future date."
                  : isTodayDate
                    ? "No more appointment slots are available for today. Please select another date."
                    : "All appointment slots are fully booked. Choose an alternative suggested date or join the waitlist."}
              </Text>

              {smartSuggestions.length > 0 && (
                <View style={{ width: "100%", marginTop: 12, marginBottom: 8 }}>
                  <Text style={{ fontSize: 13, fontWeight: "700", color: Palette.primary, marginBottom: 8 }}>
                    Smart Slot Suggestions:
                  </Text>
                  {smartSuggestions.map((sug: { date: string; dayName: string; availableCount: number; sampleSlots: string[] }, idx: number) => (
                    <Pressable
                      key={idx}
                      style={({ pressed }) => [
                        {
                          backgroundColor: "#F0F7FF",
                          borderColor: "#BFDBFE",
                          borderWidth: 1.5,
                          borderRadius: 10,
                          paddingVertical: 10,
                          paddingHorizontal: 12,
                          marginBottom: 8,
                          flexDirection: "row",
                          justifyContent: "space-between",
                          alignItems: "center",
                        },
                        pressed && { opacity: 0.85, transform: [{ scale: 0.99 }] }
                      ]}
                      onPress={() => {
                        const parts = sug.date.split("-");
                        if (parts.length === 3) {
                          const d = new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
                          setSelectedDate(d);
                        }
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0, marginRight: 10 }}>
                        <Text style={{ fontWeight: "700", color: Palette.text, fontSize: 13, marginBottom: 2 }} numberOfLines={1}>
                          {sug.dayName} ({sug.date})
                        </Text>
                        <Text style={{ fontSize: 11, color: Palette.textMuted }} numberOfLines={1}>
                          Sample: {sug.sampleSlots.join(", ")}
                        </Text>
                      </View>
                      <View
                        style={{
                          flexShrink: 0,
                          minWidth: 80,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: "#DBEAFE",
                          borderColor: "#93C5FD",
                          borderWidth: 1,
                          borderRadius: 12,
                          paddingHorizontal: 10,
                          paddingVertical: 4,
                        }}
                      >
                        <Text
                          style={{
                            color: "#1D4ED8",
                            fontWeight: "700",
                            fontSize: 11,
                            textAlign: "center",
                          }}
                          numberOfLines={1}
                        >
                          {sug.availableCount} Slots
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              )}

              <Pressable
                style={({ pressed }) => [
                  {
                    backgroundColor: waitlistJoining ? "#93C5FD" : Palette.primary,
                    paddingVertical: 12,
                    paddingHorizontal: 18,
                    borderRadius: 10,
                    marginTop: 10,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                    shadowColor: Palette.primary,
                    shadowOffset: { width: 0, height: 2 },
                    shadowOpacity: 0.15,
                    shadowRadius: 4,
                    elevation: 2,
                  },
                  pressed && { opacity: 0.85, transform: [{ scale: 0.98 }] },
                ]}
                disabled={waitlistJoining}
                onPress={handleJoinWaitlist}
              >
                {waitlistJoining ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Ionicons name="time-outline" size={17} color="#FFFFFF" />
                )}
                <Text style={{ color: "#FFFFFF", fontWeight: "700", fontSize: 13 }}>
                  {waitlistJoining ? "Joining Priority Waitlist..." : "Join Priority Waitlist"}
                </Text>
              </Pressable>

              {waitlistMessage ? (
                <Text style={{ fontSize: 12, color: waitlistMessage.startsWith("✓") ? "#16A34A" : "#DC2626", marginTop: 8, textAlign: "center" }}>
                  {waitlistMessage}
                </Text>
              ) : null}
            </View>
          ) : (
            <View style={styles.sessionsContainer}>
              {/* Morning Session */}
              {morning.length > 0 ? (
                <View style={styles.sessionGroup}>
                  <View style={styles.sessionHeader}>
                    <Ionicons
                      name="sunny-outline"
                      size={16}
                      color={Palette.primaryDark}
                    />
                    <Text style={styles.sessionTitle}>Morning</Text>
                    <Text style={styles.sessionCount}>
                      {morning.length} slots
                    </Text>
                  </View>
                  <View style={styles.slotGrid}>
                    {morning.map((slot) => {
                      const active = slot === selectedSlot;
                      return (
                        <Pressable
                          key={slot}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => setSelectedSlot(slot)}
                          style={({ pressed }) => [
                            styles.slot,
                            active && styles.slotActive,
                            pressed && styles.slotPressed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.slotText,
                              active && styles.slotTextActive,
                            ]}
                          >
                            {slot}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {/* Afternoon Session */}
              {afternoon.length > 0 ? (
                <View style={styles.sessionGroup}>
                  <View style={styles.sessionHeader}>
                    <Ionicons
                      name="partly-sunny-outline"
                      size={16}
                      color={Palette.primaryDark}
                    />
                    <Text style={styles.sessionTitle}>Afternoon</Text>
                    <Text style={styles.sessionCount}>
                      {afternoon.length} slots
                    </Text>
                  </View>
                  <View style={styles.slotGrid}>
                    {afternoon.map((slot) => {
                      const active = slot === selectedSlot;
                      return (
                        <Pressable
                          key={slot}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => setSelectedSlot(slot)}
                          style={({ pressed }) => [
                            styles.slot,
                            active && styles.slotActive,
                            pressed && styles.slotPressed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.slotText,
                              active && styles.slotTextActive,
                            ]}
                          >
                            {slot}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              {/* Evening Session */}
              {evening.length > 0 ? (
                <View style={styles.sessionGroup}>
                  <View style={styles.sessionHeader}>
                    <Ionicons
                      name="moon-outline"
                      size={16}
                      color={Palette.primaryDark}
                    />
                    <Text style={styles.sessionTitle}>Evening</Text>
                    <Text style={styles.sessionCount}>
                      {evening.length} slots
                    </Text>
                  </View>
                  <View style={styles.slotGrid}>
                    {evening.map((slot) => {
                      const active = slot === selectedSlot;
                      return (
                        <Pressable
                          key={slot}
                          accessibilityRole="button"
                          accessibilityState={{ selected: active }}
                          onPress={() => setSelectedSlot(slot)}
                          style={({ pressed }) => [
                            styles.slot,
                            active && styles.slotActive,
                            pressed && styles.slotPressed,
                          ]}
                        >
                          <Text
                            style={[
                              styles.slotText,
                              active && styles.slotTextActive,
                            ]}
                          >
                            {slot}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <Text style={styles.realtimeNote}>
                <Ionicons
                  name="shield-checkmark-outline"
                  size={12}
                  color={Palette.primaryDark}
                />{" "}
                Slots are reserved atomically. Double booking is prevented
                server-side.
              </Text>
            </View>
          )}
        </Card>

        {/* ---------------- Consultation Type ---------------- */}
        <Card padded style={styles.stepCard}>
          <View style={styles.stepHeading}>
            <View style={[styles.stepNumberBadge, styles.stepNumberBadgeIcon]}>
              <Ionicons name="medkit" size={14} color={Palette.white} />
            </View>
            <View style={styles.stepHeadingTextWrap}>
              <Text style={styles.stepTitle}>Consultation Type</Text>
              <Text style={styles.stepSubtitle}>
                Select in-person clinic examination or secure teleconsultation
              </Text>
            </View>
          </View>

          <View style={styles.typeRow}>
            {consultationTypes.includes("clinic") ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: consultationType === "clinic" }}
                onPress={() => setConsultationType("clinic")}
                style={[
                  styles.typeChip,
                  consultationType === "clinic" && styles.typeChipActive,
                ]}
              >
                <View
                  style={[
                    styles.typeIconBox,
                    consultationType === "clinic" && styles.typeIconBoxActive,
                  ]}
                >
                  <Ionicons
                    name="business"
                    size={20}
                    color={
                      consultationType === "clinic"
                        ? Palette.white
                        : Palette.primary
                    }
                  />
                </View>
                <View style={styles.typeChipTexts}>
                  <Text
                    style={[
                      styles.typeTitle,
                      consultationType === "clinic" && styles.typeTextActive,
                    ]}
                  >
                    Clinic Visit
                  </Text>
                  <Text
                    style={[
                      styles.typeSub,
                      consultationType === "clinic" && styles.typeTextActive,
                    ]}
                  >
                    In-person visit at hospital
                  </Text>
                </View>
              </Pressable>
            ) : null}

            {consultationTypes.includes("video") ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: consultationType === "video" }}
                onPress={handleSelectVideoConsultation}
                style={[
                  styles.typeChip,
                  consultationType === "video" && styles.typeChipActive,
                ]}
              >
                <View
                  style={[
                    styles.typeIconBox,
                    consultationType === "video" && styles.typeIconBoxActive,
                  ]}
                >
                  <Ionicons
                    name="videocam"
                    size={20}
                    color={
                      consultationType === "video"
                        ? Palette.white
                        : Palette.primary
                    }
                  />
                </View>
                <View style={styles.typeChipTexts}>
                  <Text
                    style={[
                      styles.typeTitle,
                      consultationType === "video" && styles.typeTextActive,
                    ]}
                  >
                    Video Consultation
                  </Text>
                  <Text
                    style={[
                      styles.typeSub,
                      consultationType === "video" && styles.typeTextActive,
                    ]}
                  >
                    Secure Google Meet session
                  </Text>
                </View>
              </Pressable>
            ) : null}
          </View>
        </Card>

        {/* ---------------- Step 3: Review & Payment ---------------- */}
        <Card padded style={styles.stepCard}>
          <View style={styles.stepHeading}>
            <View style={styles.stepNumberBadge}>
              <Text style={styles.stepNumberBadgeText}>3</Text>
            </View>
            <View style={styles.stepHeadingTextWrap}>
              <Text style={styles.stepTitle}>Review & Confirm</Text>
              <Text style={styles.stepSubtitle}>
                Verify appointment details and select payment method
              </Text>
            </View>
          </View>

          {/* Patient Selector ("Who is this appointment for?") */}
          <Text style={styles.payLabel}>Who is this appointment for?</Text>
          <View style={styles.patientChipsRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: selectedPatientType === "self" }}
              onPress={() => setSelectedPatientType("self")}
              style={[
                styles.patientChip,
                selectedPatientType === "self" && styles.patientChipActive,
              ]}
            >
              <Ionicons
                name="person"
                size={14}
                color={
                  selectedPatientType === "self"
                    ? Palette.primary
                    : Palette.textMuted
                }
              />
              <Text
                style={[
                  styles.patientChipText,
                  selectedPatientType === "self" &&
                    styles.patientChipTextActive,
                ]}
              >
                Myself ({user?.name ? user.name.split(" ")[0] : "Self"})
              </Text>
            </Pressable>

            {familyMembers.map((member) => {
              const active =
                selectedPatientType === "family" &&
                selectedFamilyMemberId === member._id;
              return (
                <Pressable
                  key={member._id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    setSelectedPatientType("family");
                    setSelectedFamilyMemberId(member._id);
                  }}
                  style={[
                    styles.patientChip,
                    active && styles.patientChipActive,
                  ]}
                >
                  <Ionicons
                    name="people"
                    size={14}
                    color={active ? Palette.primary : Palette.textMuted}
                  />
                  <Text
                    style={[
                      styles.patientChipText,
                      active && styles.patientChipTextActive,
                    ]}
                  >
                    {member.name} ({member.relationship})
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Pressable
            style={styles.addMemberLink}
            onPress={() => router.push("/(drawer)/health/family" as never)}
          >
            <Ionicons
              name="add-circle-outline"
              size={16}
              color={Palette.primary}
            />
            <Text style={styles.addMemberLinkText}>
              Add or manage family members
            </Text>
          </Pressable>

          {/* Active Patient Notice */}
          <View style={styles.patientNoticeBox}>
            <Ionicons
              name={
                selectedPatientType === "self"
                  ? "person-circle"
                  : "people-circle"
              }
              size={18}
              color={Palette.primary}
            />
            <Text style={styles.patientNoticeText}>
              Booking for:{" "}
              <Text style={{ fontWeight: "700", color: Palette.text }}>
                {patientName}
              </Text>{" "}
              ({patientRelationship})
              {selectedMember?.dob ? ` • DOB: ${selectedMember.dob}` : ""}
            </Text>
          </View>

          <Text style={[styles.payLabel, { marginTop: Spacing.md }]}>
            Payment Method
          </Text>
          <View style={styles.payRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: paymentMethod === "cash" }}
              onPress={() => setPaymentMethod("cash")}
              style={[
                styles.payCard,
                paymentMethod === "cash" && styles.payCardActive,
              ]}
            >
              <Ionicons
                name="cash-outline"
                size={24}
                color={
                  paymentMethod === "cash" ? Palette.white : Palette.primaryDark
                }
              />
              <Text
                style={[
                  styles.payTitle,
                  paymentMethod === "cash" && styles.payTextActive,
                ]}
              >
                Pay at Clinic
              </Text>
              <Text
                style={[
                  styles.paySub,
                  paymentMethod === "cash" && styles.payTextActive,
                ]}
              >
                Cash / UPI on arrival
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: paymentMethod === "online" }}
              onPress={() => setPaymentMethod("online")}
              style={[
                styles.payCard,
                paymentMethod === "online" && styles.payCardActive,
              ]}
            >
              <Ionicons
                name="card-outline"
                size={24}
                color={
                  paymentMethod === "online"
                    ? Palette.white
                    : Palette.primaryDark
                }
              />
              <Text
                style={[
                  styles.payTitle,
                  paymentMethod === "online" && styles.payTextActive,
                ]}
              >
                Pay Online
              </Text>
              <Text
                style={[
                  styles.paySub,
                  paymentMethod === "online" && styles.payTextActive,
                ]}
              >
                Secure Razorpay
              </Text>
            </Pressable>
          </View>

          {paymentMethod === "online" && !onlineAvailable ? (
            <FormMessage
              type="info"
              message="Razorpay native module is active in production builds. For test execution, booking will still be registered securely with online_pending status."
            />
          ) : null}

          {/* Booking Summary Box */}
          <View style={styles.summary}>
            <SummaryRow
              label="Patient"
              value={`${patientName} (${patientRelationship})`}
            />
            <SummaryRow label="Doctor" value={formatDoctorName(doctor.name)} />
            <SummaryRow label="Department" value={specialtyLabel} />
            <SummaryRow label="Hospital" value={hospitalName} />
            {hospitalPhone ? (
              <SummaryRow label="Hospital Phone" value={hospitalPhone} />
            ) : null}
            <SummaryRow
              label="Appointment Date"
              value={formatDDMMYYYY(selectedDateStr)}
            />
            <SummaryRow
              label="Selected Slot"
              value={selectedSlot || "Please select a time slot"}
            />
            <SummaryRow
              label="Consultation"
              value={
                consultationType === "video"
                  ? "Video Consultation"
                  : "Clinic Visit"
              }
            />
            <SummaryRow
              label="Payment Method"
              value={
                paymentMethod === "online"
                  ? "Online (Razorpay)"
                  : "Pay at Clinic"
              }
            />
          </View>

          {/* Charges & Cost Breakdown (Server-side Verified) */}
          <View style={styles.costBreakdownCard}>
            <View style={styles.costHeaderRow}>
              <View style={styles.costHeaderLeft}>
                <Ionicons
                  name="shield-checkmark"
                  size={18}
                  color={Palette.primary}
                />
                <Text style={styles.costHeaderTitle}>
                  Cost & Billing Breakdown
                </Text>
              </View>
              {calculatingCost ? (
                <ActivityIndicator size="small" color={Palette.primary} />
              ) : (
                <Badge
                  label={
                    billingBreakdown?.subscriptionBenefit &&
                    billingBreakdown.subscriptionBenefit > 0
                      ? `${billingBreakdown.planName || "Plan"} Covered`
                      : "Transparent Pricing"
                  }
                  variant={
                    billingBreakdown?.subscriptionBenefit &&
                    billingBreakdown.subscriptionBenefit > 0
                      ? "success"
                      : "neutral"
                  }
                />
              )}
            </View>

            <View style={styles.costLineRow}>
              <Text style={styles.costLineLabel}>Doctor Consultation Fee</Text>
              <Text style={styles.costLineVal}>
                {formatINR(billingBreakdown?.consultationFee ?? doctor.fees)}
              </Text>
            </View>

            {billingBreakdown?.serviceFee && billingBreakdown.serviceFee > 0 ? (
              <View style={styles.costLineRow}>
                <Text style={styles.costLineLabel}>Platform Service Fee</Text>
                <Text style={styles.costLineVal}>
                  {formatINR(billingBreakdown.serviceFee)}
                </Text>
              </View>
            ) : null}

            {billingBreakdown?.subscriptionBenefit &&
            billingBreakdown.subscriptionBenefit > 0 ? (
              <View style={styles.costLineRow}>
                <Text
                  style={[styles.costLineLabel, { color: Palette.success }]}
                >
                  {billingBreakdown.planName || "Subscription"} Plan Benefit
                </Text>
                <Text
                  style={[
                    styles.costLineVal,
                    { color: Palette.success, fontWeight: "700" },
                  ]}
                >
                  -{formatINR(billingBreakdown.subscriptionBenefit)}
                </Text>
              </View>
            ) : null}

            {billingBreakdown?.discount && billingBreakdown.discount > 0 ? (
              <View style={styles.costLineRow}>
                <Text
                  style={[styles.costLineLabel, { color: Palette.success }]}
                >
                  Special Discount
                </Text>
                <Text
                  style={[
                    styles.costLineVal,
                    { color: Palette.success, fontWeight: "700" },
                  ]}
                >
                  -{formatINR(billingBreakdown.discount)}
                </Text>
              </View>
            ) : null}

            <View style={[styles.divider, { marginVertical: Spacing.xs }]} />

            <View style={styles.costTotalRow}>
              <View style={{ flex: 1, paddingRight: Spacing.sm }}>
                <Text style={styles.costTotalLabel}>Total Payable Amount</Text>
                <Text style={styles.costTotalSub}>
                  {billingBreakdown?.totalAmount === 0
                    ? "Covered 100% by Subscription Plan"
                    : paymentMethod === "cash"
                      ? "Pay at clinic cash desk on arrival"
                      : "Pay securely via online Razorpay"}
                </Text>
              </View>
              <Text style={styles.costTotalVal}>
                {billingBreakdown?.totalAmount === 0
                  ? "₹0"
                  : formatINR(billingBreakdown?.totalAmount ?? doctor.fees)}
              </Text>
            </View>
          </View>

          <Button
            title={
              submitting ? "Confirming Booking..." : "Confirm & Book Visit"
            }
            icon="calendar"
            onPress={confirmBooking}
            loading={submitting}
            disabled={!selectedSlot || !doctor.available || isLeaveDate || isPastDate || visibleSlots.length === 0 || submitting}
            style={styles.confirmButton}
          />

          {!phoneValid ? (
            <Text style={styles.phoneHint}>
              * Please update your profile with a valid phone number before
              confirming booking.
            </Text>
          ) : null}
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.summaryRow}>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function ConfirmRow({
  icon,
  label,
  value,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
}) {
  return (
    <View style={styles.confirmRow}>
      <View style={styles.confirmRowLeft}>
        <Ionicons name={icon} size={17} color={Palette.primary} />
        <Text style={styles.confirmLabel}>{label}</Text>
      </View>
      <Text style={styles.confirmValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: Palette.background,
  },
  container: {
    padding: Spacing.lg,
    paddingBottom: Spacing.xxxl,
    gap: Spacing.lg,
  },
  pressed: {
    opacity: 0.7,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: Palette.surface,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: Palette.border,
    ...Shadows.sm,
  },
  headerTitles: {
    flex: 1,
    gap: 2,
  },
  headerTitle: {
    ...Typography.h3,
    color: Palette.text,
  },
  headerSubtitle: {
    ...Typography.caption,
    color: Palette.textMuted,
  },
  doctorCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: "rgba(14, 159, 142, 0.15)",
    ...Shadows.card,
  },
  doctorAvatar: {
    width: 72,
    height: 72,
    borderRadius: Radius.md,
    backgroundColor: Palette.primaryLight,
  },
  doctorInfo: {
    flex: 1,
    gap: 2,
  },
  doctorTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  doctorName: {
    ...Typography.h4,
    color: Palette.text,
    flexShrink: 1,
  },
  doctorSpecialty: {
    ...Typography.bodySmall,
    color: Palette.primaryDark,
    fontWeight: "600",
  },
  doctorHospital: {
    ...Typography.caption,
    color: Palette.textMuted,
  },
  doctorMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: Spacing.xs,
  },
  doctorFee: {
    ...Typography.label,
    color: Palette.primary,
    fontWeight: "800",
  },
  doctorFeeSub: {
    ...Typography.caption,
    color: Palette.textMuted,
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
  },
  stepWrap: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
  },
  stepItem: {
    alignItems: "center",
    gap: Spacing.xs,
  },
  stepCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: Palette.border,
    alignItems: "center",
    justifyContent: "center",
  },
  stepCircleDone: {
    backgroundColor: Palette.success,
  },
  stepCircleActive: {
    backgroundColor: Palette.primary,
  },
  stepNumber: {
    ...Typography.caption,
    color: Palette.textMuted,
    fontWeight: "700",
  },
  stepNumberActive: {
    color: Palette.white,
  },
  stepLabel: {
    ...Typography.caption,
    color: Palette.textMuted,
  },
  stepLabelActive: {
    color: Palette.primaryDark,
    fontWeight: "700",
  },
  stepLine: {
    flex: 1,
    height: 2,
    backgroundColor: Palette.border,
    marginHorizontal: Spacing.sm,
  },
  stepLineDone: {
    backgroundColor: Palette.success,
  },
  stepCard: {
    gap: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: "rgba(14, 159, 142, 0.12)",
    ...Shadows.card,
  },
  stepHeading: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
  },
  stepNumberBadge: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: Palette.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  stepNumberBadgeText: {
    color: Palette.white,
    fontSize: 13,
    fontWeight: "800",
  },
  stepNumberBadgeIcon: {
    backgroundColor: Palette.primaryDark,
  },
  stepHeadingTextWrap: {
    flex: 1,
    gap: 1,
  },
  stepTitle: {
    ...Typography.h4,
    color: Palette.text,
  },
  stepSubtitle: {
    ...Typography.caption,
    color: Palette.textMuted,
  },
  stepLive: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(16, 185, 129, 0.08)",
    paddingHorizontal: Spacing.sm,
    paddingVertical: 3,
    borderRadius: Radius.pill,
  },
  stepLiveText: {
    ...Typography.caption,
    color: Palette.success,
    fontWeight: "700",
    fontSize: 11,
  },
  dateScroll: {
    marginHorizontal: -Spacing.lg,
  },
  dateRow: {
    paddingHorizontal: Spacing.lg,
    gap: Spacing.sm,
  },
  dateTile: {
    alignItems: "center",
    gap: 3,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Palette.border,
    backgroundColor: Palette.surface,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 2,
    minWidth: 68,
  },
  dateTileActive: {
    backgroundColor: Palette.primary,
    borderColor: Palette.primary,
    ...Shadows.sm,
  },
  dateTileLeave: {
    borderColor: "rgba(232, 154, 60, 0.4)",
    backgroundColor: "rgba(232, 154, 60, 0.05)",
  },
  dateTilePressed: {
    opacity: 0.88,
    transform: [{ scale: 0.96 }],
  },
  calendarToggleContainer: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: Spacing.sm,
    paddingTop: Spacing.xs,
    borderTopWidth: 1,
    borderTopColor: Palette.border,
  },
  calendarToggleBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: Spacing.md,
    paddingVertical: 7,
    borderRadius: Radius.pill,
    backgroundColor: "rgba(37, 99, 235, 0.08)",
    borderWidth: 1,
    borderColor: "rgba(37, 99, 235, 0.2)",
  },
  calendarToggleBtnActive: {
    backgroundColor: Palette.primary,
    borderColor: Palette.primary,
  },
  calendarToggleText: {
    ...Typography.caption,
    color: Palette.primary,
    fontWeight: "700",
  },
  calendarToggleTextActive: {
    color: Palette.white,
  },
  calendarSelectedHint: {
    ...Typography.caption,
    color: Palette.textMuted,
  },
  fullCalendarBox: {
    marginTop: Spacing.sm,
    padding: Spacing.sm,
    backgroundColor: Palette.surface,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  calHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: Spacing.sm,
    paddingBottom: Spacing.sm,
  },
  calNavBtn: {
    padding: 6,
    borderRadius: Radius.pill,
    backgroundColor: Palette.background,
  },
  calNavBtnDisabled: {
    opacity: 0.3,
  },
  calMonthTitle: {
    ...Typography.label,
    color: Palette.text,
    fontWeight: "700",
  },
  calWeekdaysRow: {
    flexDirection: "row",
    justifyContent: "space-around",
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: Palette.border,
    marginBottom: 4,
  },
  calWeekdayText: {
    ...Typography.caption,
    color: Palette.textMuted,
    width: 38,
    textAlign: "center",
    fontWeight: "700",
    fontSize: 11,
  },
  calDaysGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-start",
  },
  calDayCellEmpty: {
    width: "14.28%",
    height: 38,
  },
  calDayCell: {
    width: "14.28%",
    height: 38,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Radius.sm,
    marginVertical: 2,
    position: "relative",
  },
  calDayCellSelected: {
    backgroundColor: Palette.primary,
  },
  calDayCellDisabled: {
    opacity: 0.3,
  },
  calDayCellLeave: {
    backgroundColor: "rgba(232, 154, 60, 0.15)",
  },
  calDayCellToday: {
    borderWidth: 1,
    borderColor: Palette.primary,
  },
  calDayNumber: {
    ...Typography.bodySmall,
    color: Palette.text,
    fontWeight: "600",
  },
  calDayNumberSelected: {
    color: Palette.white,
    fontWeight: "800",
  },
  calDayNumberDisabled: {
    color: Palette.textMuted,
  },
  calDayNumberLeave: {
    color: Palette.warning,
  },
  calDayNumberToday: {
    color: Palette.primary,
    fontWeight: "700",
  },
  calLeaveDot: {
    position: "absolute",
    bottom: 3,
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: Palette.warning,
  },
  dateWeekday: {
    ...Typography.caption,
    color: Palette.textMuted,
    textTransform: "capitalize",
    fontWeight: "600",
  },
  dateDay: {
    ...Typography.h3,
    color: Palette.text,
  },
  dateMonth: {
    ...Typography.caption,
    color: Palette.textMuted,
    textTransform: "uppercase",
    fontSize: 10,
    fontWeight: "700",
  },
  dateTextActive: {
    color: Palette.white,
  },
  dateTextLeave: {
    color: Palette.warning,
  },
  leaveBadge: {
    backgroundColor: Palette.warning,
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: Radius.xs,
    marginTop: 2,
  },
  leaveBadgeText: {
    color: Palette.white,
    fontSize: 9,
    fontWeight: "700",
  },
  slotLoadingWrap: {
    paddingVertical: Spacing.xl,
    alignItems: "center",
  },
  slotsStateText: {
    ...Typography.bodySmall,
    color: Palette.textMuted,
    textAlign: "center",
    paddingVertical: Spacing.md,
  },
  emptySlotsBox: {
    alignItems: "center",
    justifyContent: "center",
    gap: Spacing.xs,
    paddingVertical: Spacing.xl,
  },
  emptySlotsTitle: {
    ...Typography.bodyMedium,
    fontWeight: "700",
    color: Palette.text,
  },
  emptySlotsText: {
    ...Typography.caption,
    color: Palette.textMuted,
    textAlign: "center",
    maxWidth: 260,
  },
  sessionsContainer: {
    gap: Spacing.md,
  },
  sessionGroup: {
    gap: Spacing.xs,
  },
  sessionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingBottom: 2,
  },
  sessionTitle: {
    ...Typography.caption,
    fontWeight: "700",
    color: Palette.primaryDark,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  sessionCount: {
    ...Typography.caption,
    color: Palette.textMuted,
    fontSize: 11,
  },
  slotGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.sm,
  },
  slot: {
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: "rgba(14, 159, 142, 0.2)",
    backgroundColor: Palette.surface,
    minWidth: 92,
    alignItems: "center",
  },
  slotActive: {
    backgroundColor: Palette.primary,
    borderColor: Palette.primary,
  },
  slotPressed: {
    opacity: 0.88,
    transform: [{ scale: 0.96 }],
  },
  slotText: {
    ...Typography.bodySmall,
    color: Palette.text,
    fontWeight: "600",
  },
  slotTextActive: {
    color: Palette.white,
    fontWeight: "700",
  },
  realtimeNote: {
    ...Typography.caption,
    color: Palette.textMuted,
    marginTop: Spacing.xs,
  },
  typeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.sm,
  },
  typeChip: {
    flex: 1,
    minWidth: 140,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Palette.border,
    backgroundColor: Palette.surface,
    padding: Spacing.md,
  },
  typeChipActive: {
    backgroundColor: Palette.primaryLight,
    borderColor: Palette.primary,
  },
  typeIconBox: {
    width: 36,
    height: 36,
    borderRadius: Radius.sm,
    backgroundColor: "rgba(14, 159, 142, 0.1)",
    alignItems: "center",
    justifyContent: "center",
  },
  typeIconBoxActive: {
    backgroundColor: Palette.primary,
  },
  typeChipTexts: {
    flex: 1,
    gap: 1,
  },
  typeTitle: {
    ...Typography.bodySmall,
    color: Palette.text,
    fontWeight: "700",
  },
  typeSub: {
    ...Typography.caption,
    color: Palette.textMuted,
  },
  typeTextActive: {
    color: Palette.primaryDark,
  },
  payLabel: {
    ...Typography.caption,
    color: Palette.textMuted,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  patientChipsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.xs,
    marginTop: Spacing.xs,
    marginBottom: Spacing.xs,
  },
  patientChip: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: Spacing.sm + 4,
    paddingVertical: Spacing.xs + 2,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: Palette.border,
    backgroundColor: Palette.surfaceAlt,
    gap: 6,
  },
  patientChipActive: {
    backgroundColor: `${Palette.primary}20`,
    borderColor: Palette.primary,
  },
  patientChipText: {
    ...Typography.caption,
    color: Palette.textMuted,
  },
  patientChipTextActive: {
    color: Palette.primary,
    fontWeight: "700",
  },
  addMemberLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: Spacing.xs,
    marginBottom: Spacing.xs,
  },
  addMemberLinkText: {
    ...Typography.caption,
    color: Palette.primary,
    fontWeight: "600",
  },
  patientNoticeBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: `${Palette.primary}10`,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs + 2,
    borderRadius: Radius.sm,
    marginTop: Spacing.xs,
    marginBottom: Spacing.xs,
  },
  patientNoticeText: {
    ...Typography.caption,
    color: Palette.textMuted,
    flex: 1,
  },
  payRow: {
    flexDirection: "row",
    gap: Spacing.sm,
    flexWrap: "wrap",
  },
  payCard: {
    flex: 1,
    minWidth: 140,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: Palette.border,
    backgroundColor: Palette.surface,
    padding: Spacing.md,
    gap: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  payCardActive: {
    backgroundColor: Palette.primary,
    borderColor: Palette.primary,
  },
  payTitle: {
    ...Typography.bodySmall,
    color: Palette.text,
    fontWeight: "700",
    marginTop: Spacing.xs,
  },
  paySub: {
    ...Typography.caption,
    color: Palette.textMuted,
  },
  payTextActive: {
    color: Palette.white,
  },
  summary: {
    borderTopWidth: 1,
    borderTopColor: Palette.divider,
    paddingTop: Spacing.sm,
    marginTop: Spacing.xs,
  },
  summaryRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 5,
    gap: Spacing.sm,
  },
  summaryLabel: {
    ...Typography.caption,
    color: Palette.textMuted,
  },
  summaryValue: {
    ...Typography.bodySmall,
    color: Palette.text,
    fontWeight: "600",
    flexShrink: 1,
    textAlign: "right",
  },
  divider: {
    height: 1,
    backgroundColor: Palette.divider,
    marginVertical: Spacing.sm,
  },
  costBreakdownCard: {
    backgroundColor: Palette.surfaceAlt,
    borderRadius: Radius.md,
    padding: Spacing.md,
    marginTop: Spacing.md,
    borderWidth: 1,
    borderColor: Palette.border,
  },
  costHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: Spacing.xs,
  },
  costHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
  },
  costHeaderTitle: {
    ...Typography.bodySmall,
    fontWeight: "700",
    color: Palette.text,
  },
  costLineRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 3,
  },
  costLineLabel: {
    ...Typography.caption,
    color: Palette.textMuted,
  },
  costLineVal: {
    ...Typography.bodySmall,
    color: Palette.text,
    fontWeight: "600",
  },
  costTotalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: Spacing.xs,
  },
  costTotalLabel: {
    ...Typography.bodyMedium,
    fontWeight: "800",
    color: Palette.text,
  },
  costTotalSub: {
    ...Typography.caption,
    color: Palette.textMuted,
    marginTop: 2,
  },
  costTotalVal: {
    ...Typography.h3,
    color: Palette.primaryDark,
    fontWeight: "800",
  },
  totalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: Spacing.sm,
    borderTopWidth: 1,
    borderTopColor: Palette.divider,
  },
  totalLabel: {
    ...Typography.bodyMedium,
    fontWeight: "700",
    color: Palette.text,
  },
  totalValue: {
    ...Typography.h4,
    color: Palette.primaryDark,
    fontWeight: "800",
  },
  confirmButton: {
    marginTop: Spacing.xs,
  },
  phoneHint: {
    ...Typography.caption,
    color: Palette.warning,
    textAlign: "center",
    marginTop: Spacing.xs,
  },
  confirmContainer: {
    padding: Spacing.lg,
    paddingBottom: Spacing.xxxl,
    gap: Spacing.md,
  },
  confirmIconWrap: {
    alignItems: "center",
    marginTop: Spacing.xl,
  },
  confirmPulseRing: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: "rgba(46, 158, 91, 0.12)",
    alignItems: "center",
    justifyContent: "center",
  },
  confirmIconCircle: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: Palette.success,
    alignItems: "center",
    justifyContent: "center",
    ...Shadows.md,
  },
  confirmTitle: {
    ...Typography.h2,
    color: Palette.text,
    textAlign: "center",
  },
  confirmSubtitle: {
    ...Typography.bodyMedium,
    color: Palette.textMuted,
    textAlign: "center",
    maxWidth: 320,
    alignSelf: "center",
  },
  referenceBadgeWrap: {
    alignSelf: "center",
    backgroundColor: "rgba(14, 159, 142, 0.08)",
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.pill,
    alignItems: "center",
    gap: 2,
    marginTop: Spacing.xs,
  },
  referenceLabel: {
    fontSize: 10,
    color: Palette.primaryDark,
    textTransform: "uppercase",
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  referenceValue: {
    ...Typography.h4,
    color: Palette.primary,
    fontWeight: "800",
  },
  confirmCard: {
    marginTop: Spacing.sm,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: "rgba(14, 159, 142, 0.15)",
    ...Shadows.card,
  },
  confirmRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: Spacing.sm,
    paddingVertical: Spacing.sm + 2,
    borderBottomWidth: 1,
    borderBottomColor: Palette.divider,
  },
  confirmRowLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
  },
  confirmLabel: {
    ...Typography.caption,
    color: Palette.textMuted,
    fontWeight: "600",
  },
  confirmValue: {
    ...Typography.bodySmall,
    color: Palette.text,
    fontWeight: "700",
    flexShrink: 1,
    textAlign: "right",
  },
  confirmActions: {
    gap: Spacing.sm,
    marginTop: Spacing.md,
  },
  unavailableContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: Spacing.xl,
    gap: Spacing.md,
  },
  unavailableIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: "#FEF3C7",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: Spacing.sm,
  },
  unavailableTitle: {
    ...Typography.h3,
    color: Palette.text,
    textAlign: "center",
  },
  unavailableMessage: {
    ...Typography.body,
    color: Palette.textMuted,
    textAlign: "center",
    lineHeight: 22,
    maxWidth: 320,
    marginBottom: Spacing.md,
  },
  unavailableActions: {
    width: "100%",
    gap: Spacing.sm,
  },
  rebookBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    backgroundColor: `${Palette.primary}12`,
    borderWidth: 1,
    borderColor: `${Palette.primary}30`,
    borderRadius: Radius.md,
    padding: Spacing.md,
    marginBottom: Spacing.sm,
  },
  rebookBannerIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: `${Palette.primary}20`,
    alignItems: "center",
    justifyContent: "center",
  },
  rebookBannerTexts: {
    flex: 1,
    gap: 2,
  },
  rebookBannerTitle: {
    ...Typography.label,
    fontSize: 13,
    color: Palette.primaryDark,
    fontWeight: "700",
  },
  rebookBannerDesc: {
    ...Typography.caption,
    color: Palette.textMuted,
  },
});
