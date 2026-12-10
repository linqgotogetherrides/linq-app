import RideLocationPicker from '@/src/components/RideLocationPicker';

/** Standalone host used by ride creation; Home embeds this same picker in a sheet. */
export default function RideLocationFlow() {
  return <RideLocationPicker />;
}
