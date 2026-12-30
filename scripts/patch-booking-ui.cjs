const fs = require('fs');
const path = require('path');

const bookingPath = path.join(__dirname, '..', 'app', 'booking', '[doctorId].tsx');
let content = fs.readFileSync(bookingPath, 'utf8');

// 1. Move selectedDateStr, isLeaveDate, isPastDate, isTodayDate above handleJoinWaitlist
const target1 = `  const handleJoinWaitlist = async () => {
    if (!doctorId || waitlistJoining) return;
    setWaitlistJoining(true);
    setWaitlistMessage("");
    try {
      const res = await appointmentService.registerAppointmentWaitlist({
        doctorId,
        preferredDate: selectedDateStr,
        preferredTimeSlot: "any",
      });
      setWaitlistMessage("✓ Successfully registered on the waitlist! You will be notified instantly when a slot opens.");
    } catch (err: any) {
      setWaitlistMessage(err?.response?.data?.message || err?.message || "Could not register on waitlist");
    } finally {
      setWaitlistJoining(false);
    }
  };

  const selectedDateStr = toDDMMYYYY(selectedDate);
  const isLeaveDate = Boolean(doctor?.leaveDates?.includes(selectedDateStr));
  const isPastDate = isDatePastIST(selectedDate);
  const isTodayDate = isDateTodayIST(selectedDate);`;

const replacement1 = `  const selectedDateStr = toDDMMYYYY(selectedDate);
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
      setWaitlistMessage(msg.startsWith("✓") ? msg : \`✓ \${msg}\`);
    } catch (err: any) {
      const serverMsg = err?.serverMessage || err?.response?.data?.message || err?.message || "Could not register on waitlist";
      setWaitlistMessage(serverMsg);
    } finally {
      setWaitlistJoining(false);
    }
  };`;

const isCrlf = content.includes('\r\n');
const normalizedContent = content.replace(/\r\n/g, '\n');
const normalizedTarget1 = target1.replace(/\r\n/g, '\n');
const normalizedReplacement1 = replacement1.replace(/\r\n/g, '\n');

if (normalizedContent.includes(normalizedTarget1)) {
  content = normalizedContent.replace(normalizedTarget1, normalizedReplacement1);
  console.log('✓ Target 1 (handleJoinWaitlist ordering & logic) patched successfully');
} else {
  console.error('Target 1 did not match');
}

// 2. Patch smart suggestions map and Join Waitlist button UI
const target2 = `              {smartSuggestions.length > 0 && (
                <View style={{ width: "100%", marginTop: 12, marginBottom: 8 }}>
                  <Text style={{ fontSize: 13, fontWeight: "600", color: Palette.primary, marginBottom: 6 }}>
                    Smart Slot Suggestions:
                  </Text>
                  {smartSuggestions.map((sug: { date: string; dayName: string; availableCount: number; sampleSlots: string[] }, idx: number) => (
                    <Pressable
                      key={idx}
                      style={{
                        backgroundColor: "#EFF6FF",
                        borderColor: "#BFDBFE",
                        borderWidth: 1,
                        borderRadius: 8,
                        padding: 10,
                        marginBottom: 6,
                        flexDirection: "row",
                        justifyContent: "space-between",
                        alignItems: "center",
                      }}
                      onPress={() => {
                        const parts = sug.date.split("-");
                        if (parts.length === 3) {
                          const d = new Date(parseInt(parts[2]), parseInt(parts[1]) - 1, parseInt(parts[0]));
                          setSelectedDate(d);
                        }
                      }}
                    >
                      <View>
                        <Text style={{ fontWeight: "700", color: Palette.text, fontSize: 13 }}>
                          {sug.dayName} ({sug.date})
                        </Text>
                        <Text style={{ fontSize: 11, color: Palette.textMuted }}>
                          Sample: {sug.sampleSlots.join(", ")}
                        </Text>
                      </View>
                      <Badge variant="primary" label={\`\${sug.availableCount} slots\`} />
                    </Pressable>
                  ))}
                </View>
              )}

              <Pressable
                style={{
                  backgroundColor: Palette.primary,
                  paddingVertical: 10,
                  paddingHorizontal: 16,
                  borderRadius: 8,
                  marginTop: 8,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                }}
                disabled={waitlistJoining}
                onPress={handleJoinWaitlist}
              >
                <Ionicons name="time-outline" size={16} color="#FFFFFF" />
                <Text style={{ color: "#FFFFFF", fontWeight: "600", fontSize: 13 }}>
                  {waitlistJoining ? "Joining..." : "Join Priority Waitlist"}
                </Text>
              </Pressable>`;

const replacement2 = `              {smartSuggestions.length > 0 && (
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
              </Pressable>`;

const normalizedTarget2 = target2.replace(/\r\n/g, '\n');
const normalizedReplacement2 = replacement2.replace(/\r\n/g, '\n');

if (content.includes(normalizedTarget2)) {
  content = content.replace(normalizedTarget2, normalizedReplacement2);
  console.log('✓ Target 2 (Smart Slot badge horizontal + Join Waitlist UI) patched successfully');
} else {
  console.error('Target 2 did not match');
}

fs.writeFileSync(bookingPath, isCrlf ? content.replace(/\n/g, '\r\n') : content, 'utf8');
console.log('Finished updating app/booking/[doctorId].tsx');

