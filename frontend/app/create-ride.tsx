import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, Switch, KeyboardAvoidingView, Platform, Modal } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams, Redirect } from 'expo-router';
import LinqHeader from '@/src/components/LinqHeader';
import PrimaryButton from '@/src/components/PrimaryButton';
import TimePickerModal from '@/src/components/TimePickerModal';
import DatePickerModal from '@/src/components/DatePickerModal';
import PassengerModal, { PassengerData } from '@/src/components/PassengerModal';
import Slider from '@react-native-community/slider';
import { useApp } from '@/src/context/AppContext';
import { LocationCoordinates } from '@/src/services/locationService';
import { rideService } from '@/src/services/rideService';
import {
  clearRideDraft,
  getRideDraft,
  suggestPricePerSeat,
  updateRideDraft,
} from '@/src/lib/rideDraft';
import {
  formatTravelDate,
  isDateBeforeToday,
  isScheduleInPast,
  isSameCalendarDay,
  isTimeBeforeNow,
  toIsoDate,
} from '@/src/lib/rideSchedule';
import SavePlaceSheet from '@/src/components/SavePlaceSheet';
import { useRouteMetrics } from '@/src/hooks/useRouteMetrics';
import type { SavedLocation } from '@/src/types';
import { colors, spacing, font, radius, shadow } from '@/src/theme/tokens';
import { calculateFairShare, calculatePassengerContribution, updateRouteAndPricing, updateSliderPercentage, getSliderDisplay, getBreakdownText, VEHICLE_OPERATING_COSTS } from '@/src/lib/rideDraft';

const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const DAY_PRESETS = [
  { label: 'Mon - Sat', days: [0, 1, 2, 3, 4, 5] },
  { label: 'Mon - Fri', days: [0, 1, 2, 3, 4] },
  { label: 'All days', days: [0, 1, 2, 3, 4, 5, 6] },
  { label: 'Weekends', days: [5, 6] },
];

export default function CreateRide() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    rideId?: string;
    pickup?: string;
    destination?: string;
    type?: string;
    rideType?: string;
    travelTime?: string;
    returnTime?: string;
    travelDate?: string;
    pickupLatitude?: string;
    pickupLongitude?: string;
    pickupAccuracy?: string;
    pickupTimestamp?: string;
    destinationLatitude?: string;
    destinationLongitude?: string;
    destinationAccuracy?: string;
    destinationTimestamp?: string;
  }>();
  const {
    user,
    showToast,
    locationFlowResult,
    clearLocationFlowResult,
  } = useApp();

  const [rideType, setRideType] = useState<'daily' | 'planned'>(
    params.rideType === 'planned' ? 'planned' : 'daily'
  );
  const savedDefaultPickup = user?.savedLocations?.defaultPickup;
  const savedDefaultDrop = user?.savedLocations?.defaultDrop;
  const [pickup, setPickup] = useState(
    params.pickup || savedDefaultPickup?.label || user?.homeAddress || ''
  );
  const [pickupCoordinates, setPickupCoordinates] = useState<LocationCoordinates | null>(() => {
    const latitude = Number(params.pickupLatitude);
    const longitude = Number(params.pickupLongitude);
    if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
      return {
        latitude,
        longitude,
        accuracy: Number.isFinite(Number(params.pickupAccuracy)) ? Number(params.pickupAccuracy) : null,
        timestamp: Number.isFinite(Number(params.pickupTimestamp)) ? Number(params.pickupTimestamp) : undefined,
      };
    }
    return savedDefaultPickup && (!params.pickup || params.pickup === savedDefaultPickup.label)
      ? { latitude: savedDefaultPickup.latitude, longitude: savedDefaultPickup.longitude }
      : null;
  });
  const [destination, setDestination] = useState(params.destination || savedDefaultDrop?.label || '');
  const [destinationCoordinates, setDestinationCoordinates] = useState<LocationCoordinates | null>(() => {
    const latitude = Number(params.destinationLatitude);
    const longitude = Number(params.destinationLongitude);
    if (Number.isFinite(latitude) && Number.isFinite(longitude)) {
      return {
        latitude,
        longitude,
        accuracy: Number.isFinite(Number(params.destinationAccuracy)) ? Number(params.destinationAccuracy) : null,
        timestamp: Number.isFinite(Number(params.destinationTimestamp)) ? Number(params.destinationTimestamp) : undefined,
      };
    }
    return savedDefaultDrop && (!params.destination || params.destination === savedDefaultDrop.label)
      ? { latitude: savedDefaultDrop.latitude, longitude: savedDefaultDrop.longitude }
      : null;
  });
  const [pendingSave, setPendingSave] = useState<SavedLocation | null>(null);

  // Route and price follow whichever pair of locations is currently valid.
  const routePickup = useMemo<SavedLocation | null>(
    () =>
      pickupCoordinates && pickup
        ? {
            label: pickup,
            address: pickup,
            latitude: pickupCoordinates.latitude,
            longitude: pickupCoordinates.longitude,
          }
        : null,
    [pickup, pickupCoordinates]
  );
  const routeDrop = useMemo<SavedLocation | null>(
    () =>
      destinationCoordinates && destination
        ? {
            label: destination,
            address: destination,
            latitude: destinationCoordinates.latitude,
            longitude: destinationCoordinates.longitude,
          }
        : null,
    [destination, destinationCoordinates]
  );
  const { metrics: routeMetrics } = useRouteMetrics(routePickup, routeDrop);

  const [days, setDays] = useState<number[]>([0, 1, 2, 3, 4, 5]);
  const [presetIdx, setPresetIdx] = useState(0);
  const [hasVehicle, setHasVehicle] = useState(false);
  const [transport, setTransport] = useState<'car' | 'bike' | 'auto'>('car');
  const [availableSeats, setAvailableSeats] = useState(1);
  const draft = getRideDraft();
  // Price is now the passenger contribution (at current slider percentage)
  const [price, setPrice] = useState<number>(draft?.price ?? 0);
  const [womenOnly, setWomenOnly] = useState(user?.womenOnlyMode ?? false);
  const [model, setModel] = useState('');
  const [plate, setPlate] = useState('');
  const [published, setPublished] = useState(false);
  const [publishedStatus, setPublishedStatus] = useState<'active' | 'draft'>('active');
  const [publishing, setPublishing] = useState(false);
  // No invented times: an unset time stays unset and renders blank.
  const [travelTime, setTravelTime] = useState<string>(
    draft?.travelTime || params.travelTime || '',
  );
  const [returnTime, setReturnTime] = useState<string>(
    draft?.returnTime || params.returnTime || '',
  );
  // ISO yyyy-MM-dd, not a label. Dates were previously kept as display strings
  // ("Sat, 24 Aug") which the database write rejected, so travel_date was always
  // stored as NULL and could never be compared against the clock.
  const [travelDate, setTravelDate] = useState<string>(
    toIsoDate(draft?.travelDate) ?? toIsoDate(params.travelDate) ?? '',
  );
  const [passengers, setPassengers] = useState<{ name: string; sub: string; self?: boolean; data?: PassengerData }[]>([
    { name: 'Passenger 1', sub: 'Myself', self: true },
  ]);
  const [occPassengers, setOccPassengers] = useState<{ name: string; sub: string; self?: boolean; data?: PassengerData }[]>([
    { name: 'Occupant 1', sub: 'Myself', self: true }
  ]);

  // ============================================================
  // PRICING CALCULATION: Update route and pricing when locations or vehicle changes
  // ============================================================

  // Recalculate pricing when route metrics, vehicle, or occupancy changes
  const pricingReactMemo = useMemo(() => {
    if (!routeMetrics) return;
    const vehicleKind = transport; // 'car' | 'bike' | 'auto'
    const totalOccupants = Math.max(1, availableSeats + occPassengers.length); // driver + passengers

    return updateRouteAndPricing(
      routeMetrics.distanceMeters,
      vehicleKind,
      totalOccupants
    );
  }, [routeMetrics?.distanceMeters, transport, availableSeats, occPassengers.length]);

  // Sync draft state from memo
  useEffect(() => {
    if (pricingReactMemo) {
      setPrice(pricingReactMemo.price);
      setPassengers(pricingReactMemo.passengers ?? passengers);
      setOccPassengers(pricingReactMemo.occPassengers ?? occPassengers);
    }
  }, [pricingReactMemo?.price, pricingReactMemo?.passengers, pricingReactMemo?.occPassengers, price, passengers, occPassengers]);

  // One source of truth for the displayed price. Previously the label showed the
  // raw state (0 on a fresh form) while the slider thumb sat at its floor, so
  // the two disagreed about what the price was.
  const priceFloor = 0;
  const priceCeiling = // No upper ceiling - max is 100% of fair share, enforced server-side
    draft?.fairSharePerPerson ?? 0;
  // The effective ceiling is the fair share; slider max is dynamically set

  const sliderPrice = price; // Use price directly; it's already calibrated to fair share
  const pricingPercentage = draft?.pricingPercentage ?? 100;
  const priceIsSet = price >= 0; // Always valid now

  // For a ride today, departure times already gone must not be selectable.
  // A future date has no such restriction.
  const earliestMinutes = React.useMemo(() => {
    if (isDateBeforeToday(travelDate)) return 0;
    if (travelDate && !isSameCalendarDay(travelDate, new Date())) return undefined;
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  }, [travelDate]);

  // Editing an existing post: load it once and prefill the form.
  const [editingRideId, setEditingRideId] = useState<string | null>(params.rideId ?? null);

  React.useEffect(() => {
    if (!params.rideId || !user?.id) return;
    let cancelled = false;
    (async () => {
      const rideId = params.rideId;
      if (!rideId) return;
      const existing = await rideService.getRideById(rideId);
      if (cancelled || !existing) return;
      setPickup(existing.pickup.label);
      if (existing.pickup.latitude != null && existing.pickup.longitude != null) {
        setPickupCoordinates({
          latitude: existing.pickup.latitude,
          longitude: existing.pickup.longitude,
        });
      }
      setDestination(existing.destination.label);
      if (existing.destination.latitude != null && existing.destination.longitude != null) {
        setDestinationCoordinates({
          latitude: existing.destination.latitude,
          longitude: existing.destination.longitude,
        });
      }
      setTravelTime(existing.time ?? '');
      setReturnTime(existing.returnTime ?? '');
      setTravelDate(toIsoDate(existing.dateISO ?? existing.date) ?? '');
      // Restore the previously-set price, or calculate anew
      setPrice(existing.pricePerSeat || 0);
      setRideType(existing.type === 'planned' ? 'planned' : 'daily');
      setWomenOnly(existing.womenOnly ?? false);
      setAvailableSeats(Math.max(1, existing.seatsAvailable || 1));
      // Restore passenger/occupant counts from existing ride
      setOccPassengers(existing.occPassengers || [{ name: 'Occupant 1', sub: 'Myself', self: true }]);
    })();
    return () => {
      cancelled = true;
    };
  }, [params.rideId, user?.id]);

  React.useEffect(() => {
    if (!locationFlowResult || locationFlowResult.source !== 'create-ride') return;
    // Exactly one field changes per selection.
    if (locationFlowResult.field === 'pickup') {
      setPickup(locationFlowResult.location.label);
      setPickupCoordinates({
        latitude: locationFlowResult.location.latitude,
        longitude: locationFlowResult.location.longitude,
      });
    } else {
      setDestination(locationFlowResult.location.label);
      setDestinationCoordinates({
        latitude: locationFlowResult.location.latitude,
        longitude: locationFlowResult.location.longitude,
      });
    }
    if (locationFlowResult.isNewPlace) setPendingSave(locationFlowResult.location);
    clearLocationFlowResult();
  }, [clearLocationFlowResult, locationFlowResult]);

  // Price is derived from the real road route, not a hardcoded 150.
  React.useEffect(() => {
    // Recalculate pricing whenever route metrics change
    // This will be handled by the memo above, but also handle initial mount
    if (!routeMetrics) {
      setPrice(0);
      return;
    }
    // Recalculate price based on total distance and occupancy
    // The full segment-based pricing requires passenger pickup/drop data
    // which is collected later; for now use total-pool model
    const totalOccupants = Math.max(1, availableSeats + occPassengers.length);
    const { distanceMeters } = routeMetrics;
    const costPerKm = getCostPerKm(transport);
    const distanceKm = Math.round((distanceMeters / 1000) * 100) / 100;
    const totalCost = Math.round(distanceKm * costPerKm * 100) / 100;
    
    // Calculate fair share using total-pool model
    const { fairSharePerPerson } = calculateFairShare(totalCost, totalOccupants);
    setPrice(fairSharePerPerson); // Set price to fair share at 100%
    
    // Update draft with current pricing state
    if (pricingReactMemo) {
      updateRideDraft({
        travelTime,
        returnTime,
        travelDate,
        price,
        pricingPercentage: 100,
        vehicleKind: transport,
      });
    }
  }, [routeMetrics, availableSeats, occPassengers.length, transport]);

  // Mirror the form into the module-level draft so a remount (for example
  // after the location flow) cannot wipe what the rider already entered.
  React.useEffect(() => {
    // Update draft with current form state
    const totalOccupants = Math.max(1, availableSeats + occPassengers.length);
    if (pricingReactMemo) {
      updateRideDraft({
        travelTime,
        returnTime,
        travelDate,
        price,
        pricingPercentage,
        vehicleKind: transport,
      });
    }
  }, [travelTime, returnTime, travelDate, price, pricingPercentage, transport]);

  // Modals
  const [timePicker, setTimePicker] = useState<null | 'travel' | 'return'>(null);
  const [datePicker, setDatePicker] = useState(false);
  const [womenOnlyInfo, setWomenOnlyInfo] = state(false);
  // Note: occPassengers state is managed separately for occupied seats UI

  const openAddPassenger = () => setPassengerModal({ open: true, idx: null, type: 'req' });
  const openEditPassenger = (idx: number) => setPassengerModal({ open: true, idx, type: 'req' });
  const openEditOccupied = (idx: number) => setPassengerModal({ open: true, idx, type: 'occ' });

  const savePassenger = (p: PassengerData) => {
    const label = `${p.name}${p.age ? ` • ${p.age}` : ''}${p.phone ? ` • ${p.phone}` : ''}`;
    if (passengerModal.type === 'req') {
      setPassengers((list) => {
        if (passengerModal.idx !== null) {
          const copy = [...list];
          copy[passengerModal.idx] = { ...copy[passengerModal.idx], name: p.name, sub: label, data: p };
          return copy;
        }
        return [...list, { name: p.name, sub: label, data: p }];
      });
    } else {
      setOccPassengers((list) => {
        if (passengerModal.idx !== null) {
          const copy = [...list];
          copy[passengerModal.idx] = { ...copy[passengerModal.idx], name: p.name, sub: label, data: p };
          return copy;
        }
        return [...list, { name: p.name, sub: label, data: p }];
      });
    }
    setPassengerModal({ open: false, idx: null, type: 'req' });
    showToast('Passenger saved');
  };
  const removePassenger = (idx: number) => setPassengers((p) => p.filter((_, i) => i !== idx));
  const removeOccPassenger = (idx: number) => setOccPassengers((p) => p.filter((_, i) => i !== idx));

  const addSeat = () => {
    if (passengers.length >= 6) return;
    setPassengers((p) => [...p, { name: `Passenger ${p.length + 1}`, sub: 'Tap to add details' }]);
  };

  const removeSeat = () => {
    if (passengers.length <= 1) return;
    setPassengers((p) => p.slice(0, -1));
  };

  const addOccSeat = () => {
    if (occPassengers.length >= 5) return;
    setOccPassengers((p) => [...p, { name: `Occupant ${p.length + 1}`, sub: 'Tap to add details' }]);
  };
  const removeOccSeat = () => {
    if (occPassengers.length <= 1) return;
    setOccPassengers((p) => p.slice(0, -1));
  };

  const toggleDay = (i: number) => {
    setPresetIdx(-1);
    setDays((d) => (d.includes(i) ? d.filter((x) => x !== i) : [...d, i]));
  };

  const openLocationFlow = (field: 'pickup' | 'drop') => {
    // The selector receives the opposite end so it can reject duplicates.
    const opponent =
      field === 'pickup'
        ? destinationCoordinates && destination
          ? { label: destination, latitude: destinationCoordinates.latitude, longitude: destinationCoordinates.longitude }
          : null
        : pickupCoordinates && pickup
          ? { label: pickup, latitude: pickupCoordinates.latitude, longitude: pickupCoordinates.longitude }
          : null;
    router.push({
      pathname: '/ride-location-flow',
      params: {
        source: 'create-ride',
        field,
        ...(opponent
          ? {
              opponentAddress: opponent.label,
              opponentLatitude: opponent.latitude.toString(),
              opponentLongitude: opponent.longitude.toString(),
            }
          : {}),
      },
    });
  };

  const saveRide = async (status: 'active' | 'draft') => {
    // Validate pricing before publishing
    // Check that contribution does not exceed fair share
    const totalOccupants = Math.max(1, availableSeats + occPassengers.length);
    const fairShare = draft?.fairSharePerPerson ?? 0;

    if (price > fairShare) {
      showToast('Contribution cannot exceed the fair share per passenger. Please adjust the slider.');
      return;
    }

    // A price of 0 is "not set", not free. Refuse to publish rather than write a
    // row that later renders as a bogus Rs 0 seat. Only riders are asked for one.
    // A planned ride cannot be dated in the past. Daily rides recur, so only the
    // time is checked for those.
    if (travelDate && isScheduleInPast(travelDate, travelTime)) {
      showToast('Choose a travel date and time that have not already passed.');
      return;
    }
    if (!travelDate && travelTime && isTimeBeforeNow(travelTime)) {
      showToast('Choose a travel time that has not already passed.');
      return;
    }
    if (priceRequired && !priceIsSet) {
      showToast('Set a price per seat before saving.');
      return;
    }

    if (editingRideId && user?.id) {
      // Update the existing post rather than creating a second one.
      setPublishing(true);
      try {
        const result = await rideService.updateOwnRide(editingRideId, user.id, {
          time: travelTime,
          returnTime,
          date: travelDate,
          pricePerSeat: price,
          seatsAvailable: availableSeats,
          womenOnly,
          status,
          pickup: { label: pickup, address: pickup },
          destination: { label: destination, address: destination },
        });
        if (!result.ok) throw new Error(result.error ?? 'Could not update the ride');
        clearRideDraft();
        setEditingRideId(null);
        setPublished(true);
        setPublishedStatus(status);
        return true;
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not update the ride.');
        return false;
      } finally {
        setPublishing(false);
      }
    }

    if (!user) {
      router.replace('/onboarding');
      return false;
    }
    if (!pickup.trim() || !pickupCoordinates) {
      openLocationFlow('pickup');
      return false;
    }
    if (!destination.trim() || !destinationCoordinates) {
      openLocationFlow('drop');
      return false;
    }

    setPublishing(true);
    try {
      await rideService.createRide({
        creator: user,
        pickup: {
          label: pickup,
          address: pickup,
          lat: pickupCoordinates.latitude,
          lng: pickupCoordinates.longitude,
          accuracy: pickupCoordinates.accuracy,
          timestamp: pickupCoordinates.timestamp,
        },
        destination: {
          label: destination,
          address: destination,
          lat: destinationCoordinates.latitude,
          lng: destinationCoordinates.longitude,
          accuracy: destinationCoordinates.accuracy,
          timestamp: destinationCoordinates.timestamp,
        },
        type: rideType,
        time: travelTime,
        returnTime,
        date: travelDate,
        days: days.map((day) => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][day]),
        pricePerSeat: hasVehicle ? sliderPrice : 0,
        // Only a rider has a vehicle. A seeker posting their availability has no seat to sell, so no price is
        // asked for or required. A rider offering seats must set one.
        vehicle: hasVehicle
          ? {
              id: '',
              kind: transport,
              model: model.trim() || undefined,
              numberPlate: plate.trim().toUpperCase() || undefined,
              seats: Math.max(1, availableSeats + 1),
            }
          : undefined,
        // A rider is selling seats in their own vehicle, so the count is the
        // vehicle's free seats. A seeker is asking to be collected, so what is
        // still needed is the number of people travelling with them. Using the
        // passenger count for a solo seeker gave 0, and request_ride() refuses
        // any ride with no free seat, which blocked the seeker flow entirely.
        seatsTotal: hasVehicle
          ? availableSeats + occPassengers.length
          : Math.max(1, passengers.length),
        seatsAvailable: hasVehicle
          ? Math.max(0, availableSeats)
          : Math.max(1, passengers.length),
        womenOnly,
        status,
      });
      clearRideDraft();
      setPublished(true);
      setPublishedStatus(status);
      return true;
    } catch (error) {
      // Surface the real reason instead of a generic message.
      const message =
        error instanceof Error && error.message
          ? error.message
          : 'Could not publish the ride. Please try again.';
      showToast(message);
      return false;
    } finally {
      setPublishing(false);
    }
  };

  const publish = () => saveRide('active');
  const saveDraft = () => saveRide('draft');

  if (!user) {
    return <Redirect href="/onboarding" />;
  }

  if (published) {
    const isDraft = publishedStatus === 'draft';
    return (
      <SafeAreaView style={styles.container} testID="ride-published-screen">
        <View style={styles.successWrap}>
          <View style={styles.successCircle}>
            <Ionicons name={isDraft ? 'document-text' : 'checkmark'} size={64} color={colors.textInverse} />
          </View>
          <Text style={styles.successTitle}>
            {isDraft ? 'Ride Saved as Draft' : 'Ride Published Successfully'}
          </Text>
          <Text style={styles.successSub}>
            {isDraft
              ? 'This ride is saved but not live yet. Publish it any time from Rides → Posted.'
              : 'Your ride is now live. Ride twins on your route can now request to join.'}
          </Text>
          <View style={{ alignSelf: 'stretch', marginTop: spacing['2xl'], gap: spacing.md }}>
            <PrimaryButton title="View My Rides" icon="car" onPress={() => router.replace('/(tabs)/rides')} />
            <PrimaryButton title="Back to Home" variant="secondary" onPress={() => router.replace('/(tabs)/home')} />
          </View>
        </View>
        </SafeAreaView>
    );
  }

  // ============================================================
  // SET YOUR CONTRIBUTION SECTION
  // ============================================================

  const pricingDisplay = getSliderDisplay({
    fairSharePerPerson: draft?.fairSharePerPerson,
    totalJourneyCost: draft?.totalJourneyCost,
    pricingPercentage: draft?.pricingPercentage ?? 100,
    price: draft?.price ?? 0,
    vehicleKind: draft?.vehicleKind ?? 'car',
  });

  const breakdownText = getBreakdownText({
    fairSharePerPerson: draft?.fairSharePerPerson,
    distanceKm: draft?.breakdown?.distance_km,
    costPerKm: draft?.breakdown?.cost_per_km,
    totalJourneyCost: draft?.totalJourneyCost,
    driverShare: draft?.breakdown?.driver_share,
    passengerContribution: draft?.price ?? 0,
    pricingPercentage: draft?.pricingPercentage ?? 100,
    totalOccupants: draft?.breakdown?.total_occupants ?? 1,
  });

  return (
    <SafeAreaView style={styles.container} edges={['top']} testID="create-ride-screen">
      <LinqHeader title={editingRideId ? 'Edit Ride' : 'Create Your Ride'} onBack={() => router.replace('/(tabs)/home')} />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: spacing.xl, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <Text style={styles.intro}>Got empty seats? Share your ride, split travel expenses, and connect with verified commuters nearby.</Text>

          <Text style={styles.label}>Ride Type</Text>
          <View style={styles.typeRow}>
            {(['daily', 'planned'] as const).map((t) => (
              <Pressable key={t} testID={`ride-type-${t}`} onPress={() => setRideType(t)} style={[styles.typeChip, rideType === t && styles.typeChipActive]}>
                <Ionicons name={t === 'daily' ? 'repeat' : 'calendar'} size={16} color={rideType === t ? colors.textInverse : colors.textSecondary} />
                <Text style={[styles.typeChipText, rideType === t && styles.typeChipTextActive]}>{t === 'daily' ? 'Daily' : 'Planned'}</Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.card}>
            <View style={styles.routeRow}>
              <View style={styles.routeLine}>
                <View style={[styles.dot, { backgroundColor: colors.primary }]} />
                <View style={styles.vline} />
                <View style={[styles.dot, { backgroundColor: colors.error, borderRadius: 2 }]} />
              </View>
              <View style={{ flex: 1 }}>
                <Pressable
                  style={styles.routeField}
                  testID="create-pickup-input"
                  onPress={() => openLocationFlow('pickup')}
                >
                  <Text style={styles.routeFieldLabel}>PICKUP LOCATION</Text>
                  <View style={styles.routeFieldValueRow}>
                    <Text
                      style={[styles.routeFieldValue, !pickup && styles.routeFieldPlaceholder]}
                      numberOfLines={1}
                    >
                      {pickup || 'Choose pickup location'}
                    </Text>
                    <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
                  </View>
                </Pressable>
                <View style={styles.divider} />
                <Pressable
                  style={styles.routeField}
                  testID="create-destination"
                  onPress={() => openLocationFlow('drop')}
                >
                  <Text style={styles.routeFieldLabel}>DROP LOCATION</Text>
                  <View style={styles.routeFieldValueRow}>
                    <Text
                      style={[styles.routeFieldValue, !destination && styles.routeFieldPlaceholder]}
                      numberOfLines={1}
                    >
                      {destination || 'Where are you going?'}
                    </Text>
                    <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
                  </View>
                </Pressable>
              </View>
            </View>

            {routeMetrics && (
              <View style={styles.routeReady} testID="create-route-ready">
                <Ionicons name="checkmark-circle" size={20} color={colors.success} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.routeReadyTitle}>Route ready</Text>
                  <Text style={styles.routeReadyMeta}>Pickup and drop confirmed</Text>
                </View>
              </View>
            )}

            {rideType === 'daily' ? (
              <View style={{ marginTop: spacing.lg }}>
                <View style={[styles.rowBetween, { marginBottom: spacing.sm }]}>
                  <Text style={styles.smallLabel}>Select Days</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, marginBottom: spacing.sm }}>
                  {DAY_PRESETS.map((preset, idx) => {
                    const isActive = presetIdx === idx;
                    return (
                      <Pressable 
                        key={preset.label} 
                        style={[styles.presetChip, isActive && styles.presetChipActive]} 
                        onPress={() => {
                          setPresetIdx(idx);
                          setDays(preset.days);
                        }}
                      >
                        <Text style={[styles.presetChipText, isActive && styles.presetChipTextActive]}>{preset.label}</Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                <View style={styles.daysRow}>
                  {DAYS.map((d, i) => (
                    <Pressable key={i} testID={`create-day-${i}`} onPress={() => toggleDay(i)} style={[styles.dayChip, days.includes(i) && styles.dayChipActive]}>
                      <Text style={[styles.dayText, days.includes(i) && styles.dayTextActive]}>{d}</Text>
                    </Pressable>
                  ))}
                </View>
                <View style={styles.timeGrid}>
                  <Pressable style={styles.timeBox} onPress={() => setTimePicker('travel')}><Text style={styles.smallLabel}>Travel Time</Text><View style={styles.timeSelect}><Text style={[styles.timeSelectText, !travelTime && styles.timeUnset]}>{travelTime || 'Not set'}</Text><Ionicons name="chevron-down" size={14} color={colors.textSecondary} /></View></Pressable>
                  <Pressable style={styles.timeBox} onPress={() => setTimePicker('return')}><Text style={styles.smallLabel}>Return Time</Text><View style={styles.timeSelect}><Text style={[styles.timeSelectText, !returnTime && styles.timeUnset]}>{returnTime || 'Not set'}</Text><Ionicons name="chevron-down" size={14} color={colors.textSecondary} /></View></Pressable>
                </View>
              </View>
            ) : (
              <View style={styles.timeGrid}>
                <Pressable style={styles.timeBox} onPress={() => setDatePicker(true)}><Text style={styles.smallLabel}>Travel Date</Text><View style={styles.timeSelect}><Text style={[styles.timeSelectText, !travelDate && styles.timeUnset]}>{formatTravelDate(travelDate) || 'Not set'}</Text><Ionicons name="chevron-down" size={14} color={colors.textSecondary} /></View></Pressable>
                <Pressable style={styles.timeBox} onPress={() => setTimePicker('travel')}><Text style={styles.smallLabel}>Travel Time</Text><View style={styles.timeSelect}><Text style={styles.timeSelectText}>{travelTime}</Text><Ionicons name="chevron-down" size={14} color={colors.textSecondary} /></View></Pressable>
              </View>
            )}

            <View style={[styles.rowBetween, { marginTop: spacing.lg }]}>
              <Text style={styles.smallLabelCaps}>Do you have a vehicle?</Text>
              <View style={styles.yesNo}>
                <Pressable testID="vehicle-no" onPress={() => setHasVehicle(false)} style={[styles.yesNoBtn, !hasVehicle && styles.yesNoActive]}><Text style={[styles.yesNoText, !hasVehicle && styles.yesNoTextActive]}>No</Text></Pressable>
                <Pressable testID="vehicle-yes" onPress={() => setHasVehicle(true)} style={[styles.yesNoBtn, hasVehicle && styles.yesNoActive]}><Text style={[styles.yesNoText, hasVehicle && styles.yesNoTextActive]}>Yes</Text></Pressable>
              </View>
            </View>

            {!hasVehicle ? (
              <View style={{ marginTop: spacing.lg }}>
                <Text style={styles.smallLabelCaps}>Seats Required</Text>
                <View style={styles.stepper}>
                  <Pressable testID="seats-minus" onPress={removeSeat} style={styles.stepBtn}><Ionicons name="remove" size={18} color={colors.textPrimary} /></Pressable>
                  <Text style={styles.stepVal}>{passengers.length}</Text>
                  <Pressable testID="seats-plus" onPress={addSeat} style={styles.stepBtn}><Ionicons name="add" size={18} color={colors.textPrimary} /></Pressable>
                </View>
                {passengers.map((p, idx) => p.self ? null : (
                  <Pressable key={idx} style={styles.passenger} onPress={() => !p.self && openEditPassenger(idx)}>
                    <Ionicons name="person-circle" size={28} color={colors.primary} />
                    <View style={{ flex: 1, marginLeft: spacing.sm }}><Text style={styles.pName}>{p.name}</Text><Text style={styles.pSub}>{p.sub}</Text></View>
                    <Pressable testID={`remove-passenger-${idx}`} onPress={() => removePassenger(idx)} hitSlop={8}>
                      <Ionicons name="close-circle" size={20} color={colors.textTertiary} />
                    </Pressable>
                  </Pressable>
                ))}
                <Pressable style={styles.addPassenger} testID="add-passenger" onPress={openAddPassenger}><Ionicons name="add-circle-outline" size={18} color={colors.primary} /><Text style={styles.addPassengerText}>Add passenger</Text></Pressable>
              </View>
            ) : (
              <View style={{ marginTop: spacing.lg }}>
                <Text style={styles.smallLabelCaps}>Transport Mode</Text>
                <View style={styles.transportRow}>
                  {(['car', 'bike', 'auto'] as const).map((t) => (
                    <Pressable key={t} testID={`transport-${t}`} onPress={() => setTransport(t)} style={[styles.transportChip, transport === t && styles.transportActive]}>
                      <Ionicons name={t === 'car' ? 'car-sport' : t === 'bike' ? 'bicycle' : 'car'} size={20} color={transport === t ? colors.textInverse : colors.textSecondary} />
                      <Text style={[styles.transportText, transport === t && { color: colors.textInverse }]}>{t[0].toUpperCase() + t.slice(1)}</Text>
                    </Pressable>
                  ))}
                </View>
                <Text style={styles.smallLabel}>Vehicle Model</Text>
                <View style={styles.input}><TextInput testID="vehicle-model" value={model} onChangeText={setModel} placeholder="e.g. Vitara Brezza - AC" placeholderTextColor={colors.textTertiary} style={styles.inputText} /></View>
                <Text style={styles.smallLabel}>Number Plate</Text>
                <View style={styles.input}><TextInput testID="vehicle-plate" value={plate} onChangeText={setPlate} placeholder="e.g. TS-07-UT-3789" placeholderTextColor={colors.textTertiary} autoCapitalize="characters" style={styles.inputText} /></View>

                <View style={styles.seatsGrid}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.smallLabelCaps}>Available Seats</Text>
                    <View style={styles.stepper}>
                      <Pressable testID="avail-minus" onPress={() => setAvailableSeats((s) => Math.max(0, s - 1))} style={styles.stepBtn}><Ionicons name="remove" size={16} color={colors.textPrimary} /></Pressable>
                      <Text style={styles.stepVal}>{availableSeats}</Text>
                      <Pressable testID="avail-plus" onPress={() => setAvailableSeats((s) => Math.min(6, s + 1))} style={styles.stepBtn}><Ionicons name="add" size={16} color={colors.textPrimary} /></Pressable>
                    </View>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.smallLabelCaps}>Occupied Seats</Text>
                    <View style={styles.stepper}>
                      <Pressable testID="occ-minus" onPress={removeOccSeat} style={styles.stepBtn}><Ionicons name="remove" size={16} color={colors.textPrimary} /></Pressable>
                      <Text style={styles.stepVal}>{occPassengers.length}</Text>
                      <Pressable testID="occ-plus" onPress={addOccSeat} style={styles.stepBtn}><Ionicons name="add" size={16} color={colors.textPrimary} /></Pressable>
                    </View>
                  </View>
                </View>

                {occPassengers.length > 1 && (
                  <View style={{ marginBottom: spacing.md }}>
                    {occPassengers.map((p, idx) => p.self ? null : (
                      <Pressable key={idx} style={styles.passenger} onPress={() => openEditOccupied(idx)}>
                        <Ionicons name="person-circle" size={28} color={colors.primary} />
                        <View style={{ flex: 1, marginLeft: spacing.sm }}><Text style={styles.pName}>{p.name}</Text><Text style={styles.pSub}>{p.sub}</Text></View>
                        <Pressable testID={`remove-occ-${idx}`} onPress={() => removeOccPassenger(idx)} hitSlop={8}>
                          <Ionicons name="close-circle" size={20} color={colors.textTertiary} />
                        </Pressable>
                      </Pressable>
                    ))}
                  </View>
                )}

                <View style={styles.rowBetween}>
                  <Text style={styles.smallLabelCaps}>Price Per Seat</Text>
                  <Text style={[styles.priceVal, !priceIsSet && styles.priceUnset]}>
                    {priceIsSet ? `₹${price}` : 'Not set'}
                  </Text>
                </View>

                // ============================================================
                // SET YOUR CONTRIBUTION SECTION (NEW)
                // ============================================================
                
                <View style={{ marginTop: spacing.lg, marginBottom: spacing.lg }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm }}>
                    <Text style={styles.smallLabel}>Set Your Contribution</Text>
                    <Text style={[styles.smallLabel, { color: colors.textTertiary }]}>₹{price}</Text>
                  </View>

                  <View style={styles.contributionCard}>
                    <View style={styles.expenseRow}>
                      <Text style={styles.expenseLabel}>Estimated total journey expense</Text>
                      <Text style={styles.expenseValue}>₹{draft?.totalJourneyCost?.toFixed(2) || '0.00'}</Text>
                    </View>

                    <View style={styles.fairShareRow}>
                      <Text style={styles.fairShareLabel}>Recommended fair contribution</Text>
                      <Text style={styles.fairShareValue}>₹{draft?.fairSharePerPerson?.toFixed(2) || '0.00'}</Text>
                    </View>

                    <View style={styles.sliderContainer}>
                      <Text style={styles.sliderMin}>0%</Text>
                      <Slider
                        style={{ width: '100%', height: 40, marginTop: spacing.xs, marginBottom: -spacing.xs }}
                        minimumValue={0}
                        maximumValue={100}
                        step={1}
                        value={pricingPercentage}
                        onValueChange={updateSliderPercentage}
                        minimumTrackTintColor={colors.primary}
                        maximumTrackTintColor={colors.surfaceSecondary}
                        thumbTintColor={colors.primary}
                      />
                      <View style={styles.sliderEndValues}>
                        <Text style={styles.sliderEnd}>₹0</Text>
                        <Text style={styles.sliderEnd}>₹{draft?.fairSharePerPerson?.toFixed(2) || '0'}</Text>
                      </View>
                    </View>

                    <View style={styles.yourContributionRow}>
                      <Text style={styles.yourContributionLabel}>Your contribution</Text>
                      <Text style={styles.yourContributionValue}>₹{price}</Text>
                    </View>

                    <View style={styles.breakdownBox}>
                      <Text style={styles.breakdownText}>{breakdownText}</Text>
                    </View>
                  </View>
                </View>

                {/* Anti-profit business rule message */}
                {draft?.totalJourneyCost > 0 && fairShare > 0 && (
                  <View style={{ marginTop: spacing.sm, padding: spacing.md, backgroundColor: colors.successLight, borderRadius: radius.md, borderWidth: 1, borderColor: colors.success }}>
                    <Text style={styles.antiProfitText}>

You're sharing your journey, not running a taxi service. Your contribution is calculated fairly based on shared travel expenses.

</Text>
                  </View>
                )}
              </View>

              {user?.gender === 'female' && (
                <View style={[styles.rowBetween, { marginTop: spacing.lg }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                    <Text style={styles.smallLabel}>Women only mode</Text>
                    <Pressable onPress={() => setWomenOnlyInfo(true)} style={{ padding: 4 }}>
                      <Ionicons name="information-circle" size={22} color={colors.textSecondary} />
                    </Pressable>
                  </View>
                  <Switch 
                    value={womenOnly} 
                    onValueChange={setWomenOnly} 
                    trackColor={{ false: colors.border, true: '#FF69B4' }} 
                    thumbColor="#FFFFFF"
                    //@ts-ignore
                    activeTrackColor="#FF69B4"
                    testID="create-women-only" 
                  />
                </View>
              )}
            }

            {rideType === 'daily' ? (
              <View style={{ marginTop: spacing.lg }}>
                <View style={[styles.rowBetween, { marginBottom: spacing.sm }]}>
                  <Text style={styles.smallLabel}>Select Days</Text>
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, marginBottom: spacing.sm }}>
                  {DAY_PRESETS.map((preset, idx) => {
                    const isActive = presetIdx === idx;
                    return (
                      <Pressable 
                        key={preset.label} 
                        style={[styles.presetChip, isActive && styles.presetChipActive]} 
                        onPress={() => {
                          setPresetIdx(idx);
                          setDays(preset.days);
                        }}
                      >
                        <Text style={[styles.presetChipText, isActive && styles.presetChipTextActive]}>{preset.label}</Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
                <View style={styles.daysRow}>
                  {DAYS.map((d, i) => (
                    <Pressable key={i} testID={`create-day-${i}`} onPress={() => toggleDay(i)} style={[styles.dayChip, days.includes(i) && styles.dayChipActive]}>
                      <Text style={[styles.dayText, days.includes(i) && styles.dayTextActive]}>{d}</Text>
                    </Pressable>
                  ))}
                </View>
                <View style={styles.timeGrid}>
                  <Pressable style={styles.timeBox} onPress={() => setTimePicker('travel')}><Text style={styles.smallLabel}>Travel Time</Text><View style={styles.timeSelect}><Text style={[styles.timeSelectText, !travelTime && styles.timeUnset]}>{travelTime || 'Not set'}</Text><Ionicons name="chevron-down" size={14} color={colors.textSecondary} /></View></Pressable>
                  <Pressable style={styles.timeBox} onPress={() => setTimePicker('return')}><Text style={styles.smallLabel}>Return Time</Text><View style={styles.timeSelect}><Text style={[styles.timeSelectText, !returnTime && styles.timeUnset]}>{returnTime || 'Not set'}</Text><Ionicons name="chevron-down" size={14} color={colors.textSecondary} /></View></Pressable>
                </View>
              </View>
            ) : (
              <View style={styles.timeGrid}>
                <Pressable style={styles.timeBox} onPress={() => setDatePicker(true)}><Text style={styles.smallLabel}>Travel Date</Text><View style={styles.timeSelect}><Text style={[styles.timeSelectText, !travelDate && styles.timeUnset]}>{formatTravelDate(travelDate) || 'Not set'}</Text><Ionicons name="chevron-down" size={14} color={colors.textSecondary} /></View></Pressable>
                <Pressable style={styles.timeBox} onPress={() => setTimePicker('travel')}><Text style={styles.smallLabel}>Travel Time</Text><View style={styles.timeSelect}><Text style={styles.timeSelectText}>{travelTime}</Text><Ionicons name="chevron-down" size={14} color={colors.textSecondary} /></View></Pressable>
              </View>
            )}

            <View style={styles.rowBetween}>
              <Text style={styles.smallLabelCaps}>Price Per Seat</Text>
              <Text style={[styles.priceVal, !priceIsSet && styles.priceUnset]}>
                {priceIsSet ? `₹${sliderPrice}` : 'Not set'}
              </Text>
            </View>
            <Slider
              style={{ width: '100%', height: 40, marginTop: spacing.xs, marginBottom: -spacing.xs }}
              minimumValue={priceFloor}
              maximumValue={priceCeiling}
              step={10}
              value={sliderPrice}
              onValueChange={setPrice}
              minimumTrackTintColor={colors.primary}
              maximumTrackTintColor={colors.surfaceSecondary}
              thumbTintColor={colors.primary}
            />
            <View style={styles.rowBetween}><Text style={styles.sliderEnd}>₹{priceFloor}</Text><Text style={styles.sliderEnd}>₹{priceCeiling}</Text></View>
            <Text style={styles.note}>
              {routeMetrics?.distanceMeters
                ? `Suggested at ₹${(routeMetrics.distanceMeters / 1000 * 2).toFixed(1)} per km for your ${(routeMetrics.distanceMeters / 1000).toFixed(1)} km. Drag to adjust.`
                : 'Pick your pickup and destination to get a suggested price, or drag to set your own.'}
            </Text>
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <PrimaryButton
            testID="publish-ride-button"
            title={publishing ? 'Publishing...' : 'Publish Ride'}
            loading={publishing}
            disabled={publishing}
            onPress={publish}
          />
          <View style={{ height: spacing.sm }} />
          <PrimaryButton
            testID="save-draft-button"
            title={publishing ? 'Saving...' : 'Save as Draft'}
            variant="secondary"
            loading={publishing}
            disabled={publishing}
            onPress={async () => {
              const ok = await saveDraft();
              if (ok) {
                showToast('Saved as draft. Find it under Rides → Posted.');
                router.replace('/(tabs)/rides');
              }
            }}
          />
        </View>

        <TimePickerModal
          visible={timePicker !== null}
          title={timePicker === 'return' ? 'Return time' : 'Travel time'}
          value={timePicker === 'return' ? returnTime : travelTime}
          earliestMinutes={earliestMinutes}
          onClose={() => setTimePicker(null)}
          onSelect={(t) => { if (timePicker === 'return') setReturnTime(t); else setTravelTime(t); }}
        />
        <DatePickerModal
          visible={datePicker}
          title="Travel date"
          value={travelDate}
          onClose={() => setDatePicker(false)}
          onSelect={setTravelDate}
        />
        <PassengerModal
          visible={passengerModal.open}
          initialData={
            passengerModal.idx !== null
              ? passengerModal.type === 'req'
                ? passengers[passengerModal.idx]?.data
                : occPassengers[passengerModal.idx]?.data
              : undefined
          }
          onClose={() => setPassengerModal({ open: false, idx: null, type: 'req' })}
          onSave={savePassenger}
        />

        <Modal visible={womenOnlyInfo} transparent animationType="fade">
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>Women only mode</Text>
              <Text style={styles.modalText}>If enabled, your rides and profile will only be visible to women, and you'll only see women users.</Text>
              <PrimaryButton title="Got it" onPress={() => setWomenOnlyInfo(false)} />
            </View>
          </View>
        </Modal>

      </KeyboardAvoidingView>

      {/* Optional, non-blocking offer once a location is already applied. */}
      <SavePlaceSheet
        visible={!!pendingSave}
        location={pendingSave}
        onDismiss={() => setPendingSave(null)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surfaceSecondary },
  intro: { fontSize: font.size.sm, color: colors.textSecondary, lineHeight: 20, marginBottom: spacing.lg },
  label: { fontSize: font.size.base, color: colors.textPrimary, fontWeight: font.weight.medium, marginBottom: spacing.sm },
  typeRow: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.lg },
  typeChip: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  typeChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  typeChipText: { fontSize: font.size.base, color: colors.textSecondary, fontWeight: font.weight.medium },
  typeChipTextActive: { color: colors.textInverse },

  card: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1, borderColor: colors.border, ...shadow.sm },
  routeRow: { flexDirection: 'row' },
  routeLine: { alignItems: 'center', marginRight: spacing.md, paddingTop: 14 },
  dot: { width: 10, height: 10, borderRadius: 5 },
  vline: { width: 2, flex: 1, backgroundColor: colors.border, marginVertical: 4 },
  routeField: { minHeight: 52, justifyContent: 'center' },
  routeFieldLabel: { color: colors.textTertiary, fontSize: 10, fontWeight: font.weight.bold, letterSpacing: 0.5 },
  routeFieldValueRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: 3 },
  routeFieldValue: { flex: 1, color: colors.textPrimary, fontSize: font.size.base, fontWeight: font.weight.medium },
  routeFieldPlaceholder: { color: colors.textTertiary, fontWeight: font.weight.regular },
  divider: { height: 1, backgroundColor: colors.divider, marginVertical: spacing.md },
  routeReady: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: spacing.md, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.successLight },
  routeReadyTitle: { color: colors.success, fontSize: font.size.sm, fontWeight: font.weight.bold },
  routeReadyMeta: { marginTop: 2, color: colors.textSecondary, fontSize: font.size.xs },

  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  smallLabel: { fontSize: font.size.sm, color: colors.textSecondary },
  smallLabelCaps: { fontSize: font.size.xs, color: colors.textTertiary, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: spacing.sm },
  presetChip: { paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: colors.surfaceSecondary, borderWidth: 1, borderColor: colors.border },
  presetChipActive: { backgroundColor: colors.primaryLight, borderColor: colors.primary },
  presetChipText: { fontSize: font.size.xs, color: colors.textSecondary, fontWeight: font.weight.medium },
  presetChipTextActive: { color: colors.primary },
  daysRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: spacing.md },
  dayChip: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  dayChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  dayText: { fontSize: font.size.sm, color: colors.textSecondary, fontWeight: font.weight.medium },
  dayTextActive: { color: colors.textInverse },
  timeGrid: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  timeBox: { flex: 1 },
  timeSelect: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, height: 44, marginTop: 4 },
  timeSelectText: { fontSize: font.size.base, color: colors.textPrimary, fontWeight: font.weight.medium },

  yesNo: { flexDirection: 'row', backgroundColor: colors.surfaceSecondary, borderRadius: radius.pill, padding: 3 },
  yesNoBtn: { paddingHorizontal: spacing.lg, height: 32, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  yesNoActive: { backgroundColor: colors.primary },
  yesNoText: { fontSize: font.size.sm, color: colors.textSecondary, fontWeight: font.weight.medium },
  yesNoTextActive: { color: colors.textInverse },

  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.surfaceSecondary, borderRadius: radius.md, padding: spacing.xs, marginBottom: spacing.md },
  stepBtn: { width: 36, height: 36, borderRadius: radius.sm, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border },
  stepVal: { fontSize: font.size.lg, color: colors.textPrimary, fontWeight: font.weight.medium },

  passenger: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surfaceSecondary, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.sm },
  pName: { fontSize: font.size.base, color: colors.textPrimary, fontWeight: font.weight.medium },
  pSub: { fontSize: font.size.sm, color: colors.textSecondary },
  pTag: { fontSize: font.size.xs, color: colors.primary, fontWeight: font.weight.medium },
  addPassenger: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 44, borderRadius: radius.md, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.borderStrong },
  addPassengerText: { color: colors.primary, fontSize: font.size.base, fontWeight: font.weight.medium },

  transportRow: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.lg },
  transportChip: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, height: 68, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  transportActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  transportText: { fontSize: font.size.sm, color: colors.textSecondary, fontWeight: font.weight.medium },

  input: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.surfaceSecondary, height: 48, justifyContent: 'center', paddingHorizontal: spacing.md, marginTop: 4, marginBottom: spacing.md },
  inputText: { fontSize: font.size.base, color: colors.textPrimary },

  seatsGrid: { flexDirection: 'row', gap: spacing.lg, marginBottom: spacing.md },
  priceVal: { fontSize: font.size.lg, color: colors.primary, fontWeight: font.weight.medium },
  priceUnset: { color: colors.textTertiary },
  timeUnset: { color: colors.textTertiary },

  sliderTrack: { height: 6, backgroundColor: colors.surfaceSecondary, borderRadius: 3, marginTop: spacing.md, marginBottom: spacing.sm, justifyContent: 'center' },
  sliderFill: { height: 6, backgroundColor: colors.primary, borderRadius: 3 },
  sliderThumb: { position: 'absolute', width: 22, height: 22, borderRadius: 11, backgroundColor: colors.primary, borderWidth: 3, borderColor: colors.surface, marginLeft: -11, ...shadow.sm },
  sliderEnd: { fontSize: font.size.xs, color: colors.textTertiary },

  note: { fontSize: font.size.xs, color: colors.textTertiary, marginTop: spacing.sm },

  // ============================================================
  // NEW STYLES FOR CONTRIBUTION SECTION
  // ============================================================

  contributionCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1,
    borderColor: colors.border,
    marginTop: spacing.lg,
    ...shadow.sm,
  },

  expenseRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  expenseLabel: { fontSize: font.size.sm, color: colors.textSecondary },
  expenseValue: { fontSize: font.size.lg, color: colors.primary, fontWeight: font.weight.medium },

  fairShareRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  fairShareLabel: { fontSize: font.size.sm, color: colors.textSecondary },
  fairShareValue: { fontSize: font.size.lg, color: colors.primary, fontWeight: font.weight.medium },

  sliderContainer: {
    marginVertical: spacing.md,
  },

  sliderMin: { fontSize: font.size.xs, color: colors.textTertiary, marginRight: spacing.xs },
  sliderMax: { fontSize: font.size.xs, color: colors.textTertiary, marginLeft: spacing.xs },

  sliderEndValues: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: spacing.xs,
    fontSize: font.size.xs,
    color: colors.textTertiary,
  },

  yourContributionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: spacing.sm, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.divider },
  yourContributionLabel: { fontSize: font.size.sm, color: colors.textSecondary },
  yourContributionValue: { fontSize: font.size.lg, color: colors.primary, fontWeight: font.weight.medium },

  breakdownBox: {
    marginTop: spacing.md,
    padding: spacing.md,
    backgroundColor: colors.surfaceSecondary,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    fontSize: font.size.xs,
    color: colors.textTertiary,
  },

  antiProfitCard: {
    marginTop: spacing.lg,
    padding: spacing.md,
    backgroundColor: colors.successLight,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.success,
  },

  antiProfitText: {
    fontSize: font.size.xs,
    color: colors.success,
    fontWeight: font.weight.medium,
  },

  footer: { padding: spacing.lg, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface },

  successWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing['2xl'] },
  successCircle: { width: 120, height: 120, borderRadius: 60, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.xl },
  successTitle: { fontSize: font.size['2xl'], color: colors.textPrimary, fontWeight: font.weight.medium, textAlign: 'center' },
  successSub: { fontSize: font.size.base, color: colors.textSecondary, textAlign: 'center', marginTop: spacing.sm },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: spacing.xl },
  modalContent: { backgroundColor: colors.surface, padding: spacing.xl, borderRadius: radius.lg, width: '100%', maxWidth: 340 },
  modalTitle: { fontSize: font.size.xl, fontWeight: font.weight.bold, color: colors.textPrimary, marginBottom: spacing.md },
  modalText: { fontSize: font.size.base, color: colors.textSecondary, marginBottom: spacing.xl, lineHeight: 22 },
});