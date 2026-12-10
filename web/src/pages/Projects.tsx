import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  PROJECT_EXPENSE_CATEGORIES,
  allocateProjectExpenseCents,
  formatProjectCents,
  projectExpenseTotalCents,
  type ProjectExpenseCategory,
  type SalesLocation,
  type SalesProject,
  type SalesSeminar,
} from '../../../app/src/numbers/lib/parse-projects';
import {
  seminarIdsOverlappingDateRange,
} from '../../../app/src/numbers/lib/parity-reporting';
import type { DateRangeFilter } from '../../../app/src/numbers/lib/date-range';
import { Badge, Card, ConfirmButton, Empty, Field, Modal, PageHeader, Spinner, Tabs } from '../components/ui';
import { reportError, toast } from '../lib/errors';
import {
  deleteProjectExpense,
  deleteSalesLocation,
  deleteSalesProject,
  loadSalesLocations,
  loadSalesProjects,
  loadSalesSeminars,
  saveProjectExpense,
  saveSalesLocation,
  saveSalesProject,
  saveSeminarMeta,
} from '../lib/load-projects';

type View = 'projects' | 'seminars' | 'locations';

function notesValue(value: string): string | null {
  return value.trim() || null;
}

function money(cents: number): string {
  return `$${formatProjectCents(cents)}`;
}

function dateLabel(start: string | null, end: string | null): string {
  if (!start && !end) return 'Dates not set';
  const format = (value: string) => new Date(value).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  if (!start) return `Through ${format(end!)}`;
  if (!end || start === end) return format(start);
  return `${format(start)} – ${format(end)}`;
}

export default function Projects() {
  const [view, setView] = useState<View>('projects');
  const [projects, setProjects] = useState<SalesProject[] | null>(null);
  const [seminars, setSeminars] = useState<SalesSeminar[] | null>(null);
  const [locations, setLocations] = useState<SalesLocation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [openProject, setOpenProject] = useState<string | null>(null);
  const [projectModal, setProjectModal] = useState<SalesProject | 'new' | null>(null);
  const [seminarModal, setSeminarModal] = useState<SalesSeminar | null>(null);
  const [locationModal, setLocationModal] = useState<SalesLocation | 'new' | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [nextProjects, nextSeminars, nextLocations] = await Promise.all([
        loadSalesProjects(true),
        loadSalesSeminars(),
        loadSalesLocations(true),
      ]);
      setProjects(nextProjects);
      setSeminars(nextSeminars);
      setLocations(nextLocations);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Projects could not be loaded.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function removeProject(project: SalesProject) {
    setBusy(`project:${project.id}`);
    try {
      setProjects(await deleteSalesProject(project.id));
      setSeminars(await loadSalesSeminars());
      toast('Project deleted');
    } catch (caught) {
      await reportError('projects/delete', caught, 'The project could not be deleted.');
    } finally {
      setBusy(null);
    }
  }

  async function removeLocation(location: SalesLocation) {
    setBusy(`location:${location.id}`);
    try {
      setLocations(await deleteSalesLocation(location.id));
      toast('Location deleted');
    } catch (caught) {
      await reportError('projects/location_delete', caught, 'The location could not be deleted.');
    } finally {
      setBusy(null);
    }
  }

  async function addSuggestedLocation(name: string) {
    setBusy(`suggestion:${name}`);
    try {
      setLocations(await saveSalesLocation({ id: null, name, notes: null, archived: false }));
      toast('Location added');
    } catch (caught) {
      await reportError('projects/location_suggestion', caught, 'The location could not be added.');
    } finally {
      setBusy(null);
    }
  }

  const suggestions = useMemo(() => {
    if (!seminars || !locations) return [];
    const existing = new Set(locations.map((location) => location.name.trim().toLocaleLowerCase()));
    const unique = new Map<string, string>();
    for (const seminar of seminars) {
      const label = seminar.locationLabel?.trim();
      if (label && !existing.has(label.toLocaleLowerCase())) unique.set(label.toLocaleLowerCase(), label);
    }
    return [...unique.values()].sort((left, right) => left.localeCompare(right));
  }, [locations, seminars]);

  const loading = projects === null || seminars === null || locations === null;

  return (
    <>
      <PageHeader
        title="Projects"
        sub="Group Master Manifest shows (seminars), share project expenses, and maintain the location catalog."
        actions={
          view === 'projects'
            ? <button className="btn btn-primary" onClick={() => setProjectModal('new')}>Create project</button>
            : view === 'locations'
              ? <button className="btn btn-primary" onClick={() => setLocationModal('new')}>Create location</button>
              : undefined
        }
      />
      <div className="stack">
        <Tabs
          value={view}
          onChange={setView}
          options={[
            { value: 'projects', label: 'Projects' },
            { value: 'seminars', label: 'Seminars' },
            { value: 'locations', label: 'Locations' },
          ]}
        />
        {error && <p className="form-error" role="alert">{error} <button className="link" onClick={() => void load()}>Try again</button></p>}
        {loading ? (!error && <Spinner />) : (
          <>
            {view === 'projects' && (
              <ProjectsTab
                projects={projects}
                seminars={seminars}
                openId={openProject}
                busy={busy}
                onOpen={(id) => setOpenProject((current) => current === id ? null : id)}
                onEdit={setProjectModal}
                onDelete={removeProject}
                onProjects={setProjects}
                onBusy={setBusy}
              />
            )}
            {view === 'seminars' && <SeminarsTab seminars={seminars} projects={projects} onEdit={setSeminarModal} />}
            {view === 'locations' && (
              <LocationsTab
                locations={locations}
                suggestions={suggestions}
                busy={busy}
                onEdit={setLocationModal}
                onDelete={removeLocation}
                onAddSuggestion={addSuggestedLocation}
              />
            )}
          </>
        )}
      </div>

      {projectModal && seminars && (
        <ProjectModal
          project={projectModal === 'new' ? undefined : projectModal}
          seminars={seminars}
          onClose={() => setProjectModal(null)}
          onSaved={(nextProjects, nextSeminars) => {
            setProjects(nextProjects);
            setSeminars(nextSeminars);
            setProjectModal(null);
          }}
        />
      )}
      {seminarModal && (
        <SeminarModal
          seminar={seminarModal}
          onClose={() => setSeminarModal(null)}
          onSaved={(next) => {
            setSeminars(next);
            setSeminarModal(null);
          }}
        />
      )}
      {locationModal && (
        <LocationModal
          location={locationModal === 'new' ? undefined : locationModal}
          onClose={() => setLocationModal(null)}
          onSaved={(next) => {
            setLocations(next);
            setLocationModal(null);
          }}
        />
      )}
    </>
  );
}

function ProjectsTab({
  projects,
  seminars,
  openId,
  busy,
  onOpen,
  onEdit,
  onDelete,
  onProjects,
  onBusy,
}: {
  projects: SalesProject[];
  seminars: SalesSeminar[];
  openId: string | null;
  busy: string | null;
  onOpen: (id: string) => void;
  onEdit: (project: SalesProject) => void;
  onDelete: (project: SalesProject) => Promise<void>;
  onProjects: (projects: SalesProject[]) => void;
  onBusy: (value: string | null) => void;
}) {
  if (projects.length === 0) return <Card><Empty>No projects yet. Create the first project to group seminars.</Empty></Card>;
  return (
    <>
      {projects.map((project) => {
        const open = project.id === openId;
        return (
          <Card
            key={project.id}
            title={<>{project.name} {project.archived && <Badge>Archived</Badge>}</>}
            sub={`${project.shows.length} linked show${project.shows.length === 1 ? '' : 's'}${project.notes ? ` · ${project.notes}` : ''}`}
            actions={
              <>
                <button className="btn btn-ghost btn-sm" onClick={() => onEdit(project)}>Edit</button>
                <button className="btn btn-ghost btn-sm" aria-expanded={open} onClick={() => onOpen(project.id)}>{open ? 'Close' : 'Details'}</button>
                <ConfirmButton
                  label="Delete"
                  confirmLabel="Delete project"
                  className="btn btn-danger-ghost btn-sm"
                  disabled={busy !== null}
                  onConfirm={() => onDelete(project)}
                />
              </>
            }
          >
            {open ? (
              <ProjectDetails project={project} seminars={seminars} busy={busy} onProjects={onProjects} onBusy={onBusy} />
            ) : (
              <p className="small muted">
                {project.shows.length > 0 ? project.shows.map((show) => show.name).join(', ') : 'No seminars linked.'}
              </p>
            )}
          </Card>
        );
      })}
    </>
  );
}

function ProjectDetails({
  project,
  seminars,
  busy,
  onProjects,
  onBusy,
}: {
  project: SalesProject;
  seminars: SalesSeminar[];
  busy: string | null;
  onProjects: (projects: SalesProject[]) => void;
  onBusy: (value: string | null) => void;
}) {
  const [expense, setExpense] = useState<{ description: string; category: ProjectExpenseCategory; amount: string }>({
    description: '',
    category: PROJECT_EXPENSE_CATEGORIES[0][0],
    amount: '',
  });
  const totalCents = projectExpenseTotalCents(project.expenses);
  const allocations = allocateProjectExpenseCents(totalCents, project.shows.length);

  async function addExpense(event: FormEvent) {
    event.preventDefault();
    const amount = Number(expense.amount);
    if (!Number.isFinite(amount) || amount < 0 || !/^\d+(?:\.\d{1,2})?$/.test(expense.amount.trim())) {
      toast('Enter a valid non-negative dollar amount.', 'error');
      return;
    }
    onBusy(`expense:new:${project.id}`);
    try {
      const next = await saveProjectExpense({
        id: null,
        projectId: project.id,
        description: expense.description.trim(),
        category: expense.category,
        amount: amount.toFixed(2),
      });
      onProjects(next);
      setExpense({ description: '', category: PROJECT_EXPENSE_CATEGORIES[0][0], amount: '' });
      toast('Project expense added');
    } catch (caught) {
      await reportError('projects/expense_save', caught, 'The project expense could not be saved.');
    } finally {
      onBusy(null);
    }
  }

  async function removeExpense(id: string) {
    onBusy(`expense:${id}`);
    try {
      onProjects(await deleteProjectExpense(id));
      toast('Project expense deleted');
    } catch (caught) {
      await reportError('projects/expense_delete', caught, 'The project expense could not be deleted.');
    } finally {
      onBusy(null);
    }
  }

  return (
    <div className="stack">
      <div>
        <h3>Linked shows</h3>
        {project.shows.length === 0 ? <Empty>No linked shows.</Empty> : (
          <ul className="doc-list">
            {project.shows.map((show) => {
              const seminar = seminars.find((item) => item.id === show.id);
              return (
                <li key={show.id}>
                  <div><strong>{show.name}</strong><div className="small muted">{dateLabel(show.startsAt, show.endsAt)}</div></div>
                  {seminar?.archived && <Badge>Archived</Badge>}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div>
        <h3>Shared expenses</h3>
        {project.expenses.length === 0 ? <Empty>No shared expenses.</Empty> : (
          <ul className="doc-list">
            {project.expenses.map((item) => (
              <li key={item.id}>
                <div>
                  <strong>{item.description}</strong>
                  <div className="small muted">{PROJECT_EXPENSE_CATEGORIES.find(([key]) => key === item.category)?.[1]}</div>
                </div>
                <div className="actions">
                  <strong>${item.amount}</strong>
                  <ConfirmButton
                    label="Delete"
                    confirmLabel="Delete expense"
                    className="btn btn-danger-ghost btn-sm"
                    disabled={busy !== null}
                    onConfirm={() => removeExpense(item.id)}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
        <p><strong>Total: {money(totalCents)}</strong></p>
        {project.shows.length > 0 ? (
          <ul className="doc-list">
            {project.shows.map((show, index) => (
              <li key={show.id}><span>Even allocation · {show.name}</span><strong>{money(allocations[index])}</strong></li>
            ))}
          </ul>
        ) : <p className="small muted">Link a show to calculate the even per-show allocation.</p>}
      </div>
      <form className="form-grid" onSubmit={(event) => void addExpense(event)}>
        <Field label="Description"><input required value={expense.description} onChange={(event) => setExpense({ ...expense, description: event.target.value })} /></Field>
        <Field label="Category">
          <select value={expense.category} onChange={(event) => setExpense({ ...expense, category: event.target.value as ProjectExpenseCategory })}>
            {PROJECT_EXPENSE_CATEGORIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </Field>
        <Field label="Amount">
          <input required inputMode="decimal" placeholder="0.00" value={expense.amount} onChange={(event) => setExpense({ ...expense, amount: event.target.value })} />
        </Field>
        <div className="field"><span>&nbsp;</span><button className="btn btn-primary" disabled={busy !== null}>Add expense</button></div>
      </form>
    </div>
  );
}

function SeminarsTab({ seminars, projects, onEdit }: {
  seminars: SalesSeminar[];
  projects: SalesProject[];
  onEdit: (seminar: SalesSeminar) => void;
}) {
  return (
    <>
      <p className="notice">Shows come from Master Manifest. Their names and dates are managed there; only notes and archive status are editable here.</p>
      {seminars.length === 0 ? <Card><Empty>No Master Manifest shows are available.</Empty></Card> : seminars.map((seminar) => {
        const names = seminar.projectIds
          .map((id) => projects.find((project) => project.id === id)?.name)
          .filter((name): name is string => Boolean(name));
        return (
          <Card
            key={seminar.id}
            title={<>{seminar.name} {seminar.archived && <Badge>Archived</Badge>}</>}
            sub={`${dateLabel(seminar.startsAt, seminar.endsAt)} · ${seminar.locationLabel ?? 'Location not set'}`}
            actions={<button className="btn btn-ghost btn-sm" onClick={() => onEdit(seminar)}>Edit meta</button>}
          >
            <p className="small"><strong>Projects:</strong> {names.length > 0 ? names.join(', ') : 'Not linked'}</p>
            {seminar.notes && <p className="small muted pre">{seminar.notes}</p>}
          </Card>
        );
      })}
    </>
  );
}

function LocationsTab({
  locations,
  suggestions,
  busy,
  onEdit,
  onDelete,
  onAddSuggestion,
}: {
  locations: SalesLocation[];
  suggestions: string[];
  busy: string | null;
  onEdit: (location: SalesLocation) => void;
  onDelete: (location: SalesLocation) => Promise<void>;
  onAddSuggestion: (name: string) => Promise<void>;
}) {
  return (
    <>
      {suggestions.length > 0 && (
        <Card title="Suggested from seminars" sub="These Master Manifest location labels are not in the location catalog.">
          <div className="toolbar">
            {suggestions.map((name) => (
              <button key={name} className="btn btn-sm" disabled={busy !== null} onClick={() => void onAddSuggestion(name)}>
                {busy === `suggestion:${name}` ? 'Adding…' : `Add ${name}`}
              </button>
            ))}
          </div>
        </Card>
      )}
      {locations.length === 0 ? <Card><Empty>No locations yet.</Empty></Card> : locations.map((location) => (
        <Card
          key={location.id}
          title={<>{location.name} {location.archived && <Badge>Archived</Badge>}</>}
          actions={
            <>
              <button className="btn btn-ghost btn-sm" onClick={() => onEdit(location)}>Edit</button>
              <ConfirmButton
                label="Delete"
                confirmLabel="Delete location"
                className="btn btn-danger-ghost btn-sm"
                disabled={busy !== null}
                onConfirm={() => onDelete(location)}
              />
            </>
          }
        >
          <p className="small muted pre">{location.notes ?? 'No notes.'}</p>
        </Card>
      ))}
    </>
  );
}

function ProjectModal({ project, seminars, onClose, onSaved }: {
  project?: SalesProject;
  seminars: SalesSeminar[];
  onClose: () => void;
  onSaved: (projects: SalesProject[], seminars: SalesSeminar[]) => void;
}) {
  const [form, setForm] = useState({
    name: project?.name ?? '',
    notes: project?.notes ?? '',
    archived: project?.archived ?? false,
    showIds: project?.showIds ?? [],
  });
  const [autoRange, setAutoRange] = useState<DateRangeFilter>({ start: null, end: null });
  const [busy, setBusy] = useState(false);
  const available = seminars.filter((seminar) => !seminar.archived || form.showIds.includes(seminar.id));

  function applyAutoSelect(next: DateRangeFilter) {
    setAutoRange(next);
    if (!next.start || !next.end) return;
    const matched = seminarIdsOverlappingDateRange(available, next);
    setForm((current) => ({ ...current, showIds: matched }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const nextProjects = await saveSalesProject({
        id: project?.id ?? null,
        name: form.name.trim(),
        notes: notesValue(form.notes),
        archived: form.archived,
        showIds: form.showIds,
      });
      const nextSeminars = await loadSalesSeminars();
      toast('Project saved');
      onSaved(nextProjects, nextSeminars);
    } catch (caught) {
      await reportError('projects/save', caught, 'The project could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  function toggleShow(id: string, checked: boolean) {
    setForm((current) => ({
      ...current,
      showIds: checked ? [...current.showIds, id] : current.showIds.filter((showId) => showId !== id),
    }));
  }

  return (
    <Modal
      title={project ? `Edit ${project.name}` : 'Create project'}
      onClose={onClose}
      wide
      footer={
        <>
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" form="project-form" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </>
      }
    >
      <form id="project-form" className="form-grid" onSubmit={(event) => void save(event)}>
        <Field label="Name" wide><input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
        <Field label="Notes" wide><textarea rows={3} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={form.archived} onChange={(event) => setForm({ ...form, archived: event.target.checked })} /> Archived</label>
        <div className="field wide">
          <span>Auto-select seminars by date range</span>
          <div className="date-filter-bar" style={{ marginTop: 8 }}>
            <span className="date-filter-label">From</span>
            <input
              aria-label="Project seminar start date"
              className="date-filter-input"
              type="date"
              value={autoRange.start ?? ''}
              onChange={(event) => applyAutoSelect({ ...autoRange, start: event.target.value || null })}
            />
            <span className="date-filter-label">To</span>
            <input
              aria-label="Project seminar end date"
              className="date-filter-input"
              type="date"
              value={autoRange.end ?? ''}
              onChange={(event) => applyAutoSelect({ ...autoRange, end: event.target.value || null })}
            />
          </div>
          <p className="small muted" style={{ marginTop: 6 }}>
            When both dates are set, seminars whose dates overlap the range are selected. Checkboxes stay editable afterward.
          </p>
        </div>
        <div className="field wide">
          <span>Seminars / shows</span>
          {available.length === 0 ? <Empty>No active seminars are available.</Empty> : (
            <div className="check-grid">
              {available.map((seminar) => (
                <label key={seminar.id} className={`check ${seminar.archived ? 'dim' : ''}`}>
                  <input
                    type="checkbox"
                    checked={form.showIds.includes(seminar.id)}
                    onChange={(event) => toggleShow(seminar.id, event.target.checked)}
                  />
                  <span>{seminar.name} <span className="small muted">· {dateLabel(seminar.startsAt, seminar.endsAt)}{seminar.archived ? ' · Archived' : ''}</span></span>
                </label>
              ))}
            </div>
          )}
        </div>
      </form>
    </Modal>
  );
}

function SeminarModal({ seminar, onClose, onSaved }: {
  seminar: SalesSeminar;
  onClose: () => void;
  onSaved: (seminars: SalesSeminar[]) => void;
}) {
  const [notes, setNotes] = useState(seminar.notes ?? '');
  const [archived, setArchived] = useState(seminar.archived);
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      onSaved(await saveSeminarMeta({ showId: seminar.id, notes: notesValue(notes), archived }));
      toast('Seminar updated');
    } catch (caught) {
      await reportError('projects/seminar_save', caught, 'The seminar could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={`Edit ${seminar.name}`}
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" form="seminar-form" disabled={busy}>Save</button>
        </>
      }
    >
      <form id="seminar-form" className="form-grid" onSubmit={(event) => void save(event)}>
        <Field label="Notes" wide><textarea rows={4} value={notes} onChange={(event) => setNotes(event.target.value)} /></Field>
        <label className="check"><input type="checkbox" checked={archived} onChange={(event) => setArchived(event.target.checked)} /> Archived</label>
      </form>
    </Modal>
  );
}

function LocationModal({ location, onClose, onSaved }: {
  location?: SalesLocation;
  onClose: () => void;
  onSaved: (locations: SalesLocation[]) => void;
}) {
  const [form, setForm] = useState({
    name: location?.name ?? '',
    notes: location?.notes ?? '',
    archived: location?.archived ?? false,
  });
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      onSaved(await saveSalesLocation({
        id: location?.id ?? null,
        name: form.name.trim(),
        notes: notesValue(form.notes),
        archived: form.archived,
      }));
      toast('Location saved');
    } catch (caught) {
      await reportError('projects/location_save', caught, 'The location could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      title={location ? `Edit ${location.name}` : 'Create location'}
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" form="location-form" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </>
      }
    >
      <form id="location-form" className="form-grid" onSubmit={(event) => void save(event)}>
        <Field label="Name" wide><input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
        <Field label="Notes" wide><textarea rows={3} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={form.archived} onChange={(event) => setForm({ ...form, archived: event.target.checked })} /> Archived</label>
      </form>
    </Modal>
  );
}
