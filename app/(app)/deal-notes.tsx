import { DealNoteBoard } from '../../components/deal-note-board';
import { RoleScreen } from '../../components/role-screen';

export default function DealNotesScreen() {
  return (
    <RoleScreen screen="deal-notes">
      <DealNoteBoard />
    </RoleScreen>
  );
}
