/**
 * HealPoint - hospital card with real catalog data. Links to the hospital profile.
 */
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { HospitalImage } from "@/components/HospitalImage";
import { FavoriteButton } from "@/components/FavoriteButton";
import { Badge } from "@/components/ui/Badge";
import {
  Palette,
  Radius,
  Shadows,
  Spacing,
  Typography,
} from "@/constants/theme";
import { useHospitalComparison } from "@/hooks/use-hospital-comparison";
import { hospitalPhoneNumber } from "@/lib/doctor";
import type { Hospital } from "@/types";

interface HospitalCardProps {
  hospital: Hospital;
}

function hospitalAddress(hospital: Hospital): string {
  const loc = hospital.location;
  return (
    [loc?.address, loc?.city, loc?.state].filter(Boolean).join(", ") ||
    "Address pending"
  );
}

function HospitalCardRaw({ hospital }: HospitalCardProps) {
  const router = useRouter();
  const id = String(hospital._id);
  const { isInComparison, toggleHospital } = useHospitalComparison();
  const inCompare = isInComparison(id);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View profile of ${hospital.name}`}
      onPress={() =>
        router.push({ pathname: "/hospital/[id]", params: { id } })
      }
      style={({ pressed }) => [
        styles.card,
        inCompare && styles.cardComparing,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.coverWrap}>
        <HospitalImage
          hospital={hospital}
          style={styles.cover}
          contentFit="cover"
          accessibilityLabel={`${hospital.name} photo`}
        />
        <View style={styles.favPill}>
          <FavoriteButton hospitalId={id} size={18} />
        </View>
        <View style={styles.ratingPill}>
          <Ionicons name="star" size={14} color={Palette.gold} />
          <Text style={styles.ratingText}>
            {Number(hospital.rating || 0).toFixed(1)}
          </Text>
          {Number(hospital.reviewCount || 0) > 0 ? (
            <Text style={styles.ratingCount}>({hospital.reviewCount})</Text>
          ) : null}
        </View>
      </View>

      <View style={styles.body}>
        <View style={styles.nameRow}>
          <Text style={styles.name} numberOfLines={1}>
            {hospital.name}
          </Text>
          <Ionicons name="checkmark-circle" size={16} color={Palette.primary} />
        </View>
        <Text style={styles.address} numberOfLines={2}>
          <Ionicons
            name="location-outline"
            size={13}
            color={Palette.textMuted}
          />{" "}
          {hospitalAddress(hospital)}
        </Text>
        {hospitalPhoneNumber(hospital) ? (
          <Text style={styles.phoneText} numberOfLines={1}>
            <Ionicons name="call-outline" size={13} color={Palette.primary} />{" "}
            {hospitalPhoneNumber(hospital)}
          </Text>
        ) : null}

        <View style={styles.metaRow}>
          <View style={styles.metaItem}>
            <Ionicons name="people-outline" size={15} color={Palette.primary} />
            <Text style={styles.metaText}>
              {hospital.doctorCount || 0} doctors
              {hospital.availableDoctorCount
                ? ` (${hospital.availableDoctorCount} available)`
                : ""}
            </Text>
          </View>
          <View style={styles.metaItem}>
            <Ionicons name="medkit-outline" size={15} color={Palette.primary} />
            <Text style={styles.metaText}>
              {hospital.departments?.length || 0} departments
            </Text>
          </View>
        </View>

        {hospital.departments && hospital.departments.length > 0 ? (
          <View style={styles.deptPreviewRow}>
            {hospital.departments.slice(0, 3).map((dept) => (
              <View key={dept} style={styles.deptChip}>
                <Text style={styles.deptChipText} numberOfLines={1}>
                  {dept}
                </Text>
              </View>
            ))}
            {hospital.departments.length > 3 ? (
              <Text style={styles.moreDeptsText}>
                +{hospital.departments.length - 3} more
              </Text>
            ) : null}
          </View>
        ) : null}

        <View style={styles.badgeRow}>
          {hospital.onlineConsultationAvailable ? (
            <Badge label="Video OPD" variant="success" />
          ) : null}
          {hospital.emergencyFacility ? (
            <Badge label="24/7 Emergency" variant="error" />
          ) : null}
          {hospital.icu ? <Badge label="ICU" variant="warning" /> : null}
          {Number(hospital.beds) > 0 ? (
            <Badge label={`${hospital.beds} beds`} variant="neutral" />
          ) : null}
        </View>

        <View style={styles.actionFooter}>
          <View style={styles.viewRow}>
            <View style={styles.viewIconWrap}>
              <Ionicons name="business" size={16} color={Palette.primaryDark} />
            </View>
            <Text style={styles.viewLabel}>View Profile</Text>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={Palette.primaryDark}
            />
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              inCompare
                ? `Remove ${hospital.name} from comparison`
                : `Add ${hospital.name} to comparison`
            }
            onPress={(e) => {
              e.stopPropagation?.();
              toggleHospital(hospital);
            }}
            hitSlop={6}
            style={({ pressed }) => [
              styles.compareBtn,
              inCompare && styles.compareBtnActive,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons
              name={inCompare ? "checkmark-circle" : "git-compare-outline"}
              size={15}
              color={inCompare ? Palette.white : Palette.primary}
            />
            <Text
              style={[
                styles.compareBtnText,
                inCompare && styles.compareBtnTextActive,
              ]}
            >
              {inCompare ? "Comparing" : "Compare"}
            </Text>
          </Pressable>
        </View>
      </View>
    </Pressable>
  );
}

export const HospitalCard = React.memo(HospitalCardRaw);

const styles = StyleSheet.create({
  card: {
    backgroundColor: "rgba(255, 255, 255, 0.90)",
    borderRadius: Radius.xl,
    borderWidth: 1,
    borderColor: "rgba(191, 219, 254, 0.45)",
    overflow: "hidden",
    ...Shadows.card,
  },
  pressed: {
    opacity: 0.92,
    transform: [{ scale: 0.985 }],
  },
  coverWrap: {
    height: 130,
  },
  cover: {
    width: "100%",
    height: "100%",
  },
  favPill: {
    position: "absolute",
    top: Spacing.sm,
    left: Spacing.sm,
    backgroundColor: "rgba(255,255,255,0.92)",
    borderRadius: 16,
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 2,
  },
  ratingPill: {
    position: "absolute",
    top: Spacing.sm,
    right: Spacing.sm,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: "rgba(255,255,255,0.95)",
    borderRadius: Radius.pill,
    paddingHorizontal: Spacing.sm,
    paddingVertical: 4,
  },
  ratingText: {
    ...Typography.caption,
    color: Palette.text,
    fontWeight: "700",
  },
  body: {
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  name: {
    ...Typography.h4,
    color: Palette.text,
  },
  address: {
    ...Typography.bodySmall,
    color: Palette.textMuted,
  },
  phoneText: {
    ...Typography.bodySmall,
    color: Palette.primaryDark,
    fontWeight: "600",
  },
  metaRow: {
    flexDirection: "row",
    gap: Spacing.lg,
  },
  metaItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
  },
  cardComparing: {
    borderColor: Palette.primary,
    borderWidth: 2,
  },
  metaText: {
    ...Typography.bodySmall,
    color: Palette.textMuted,
  },
  badgeRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.sm,
  },
  actionFooter: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  viewRow: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
    backgroundColor: Palette.primaryLight,
    borderRadius: Radius.md,
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.sm,
  },
  compareBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: Palette.surfaceAlt,
    borderWidth: 1.5,
    borderColor: Palette.primary,
    borderRadius: Radius.md,
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.md,
  },
  compareBtnActive: {
    backgroundColor: Palette.primary,
    borderColor: Palette.primary,
  },
  compareBtnText: {
    ...Typography.caption,
    fontWeight: "700",
    color: Palette.primary,
  },
  compareBtnTextActive: {
    color: Palette.white,
  },
  viewIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: Palette.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  viewLabel: {
    ...Typography.label,
    color: Palette.primaryDark,
    flex: 1,
  },
  ratingCount: {
    ...Typography.caption,
    color: Palette.textMuted,
    fontSize: 11,
    fontWeight: "500",
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: Spacing.xs,
  },
  deptPreviewRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: Spacing.xs,
    marginTop: 2,
  },
  deptChip: {
    backgroundColor: Palette.primaryLight,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: Radius.pill,
  },
  deptChipText: {
    ...Typography.caption,
    color: Palette.primaryDark,
    fontSize: 11,
    fontWeight: "600",
  },
  moreDeptsText: {
    ...Typography.caption,
    color: Palette.textMuted,
    fontSize: 11,
    alignSelf: "center",
  },
});
