import { BookingList } from '../../components/booking-list';
import { RoleScreen } from '../../components/role-screen';

export default function BookingsScreen() {
  return (
    <RoleScreen screen="bookings">
      <BookingList />
    </RoleScreen>
  );
}
