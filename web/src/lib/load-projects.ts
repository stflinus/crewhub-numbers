import {
  interpretSalesLocations,
  interpretSalesProjects,
  interpretSalesSeminars,
  type ProjectExpenseCategory,
  type SalesLocation,
  type SalesProject,
  type SalesSeminar,
} from '../../../app/src/numbers/lib/parse-projects';
import { supabase } from './supabase';

export async function loadSalesProjects(includeArchived = true): Promise<SalesProject[]> {
  const { data, error } = await supabase.rpc('sales_projects_list', { p_include_archived: includeArchived });
  if (error) throw new Error(error.message || 'Projects could not be loaded.');
  return interpretSalesProjects(data);
}

export async function saveSalesProject(input: {
  id: string | null;
  name: string;
  notes: string | null;
  archived: boolean;
  showIds: string[];
}): Promise<SalesProject[]> {
  const { data, error } = await supabase.rpc('sales_project_upsert', {
    p_id: input.id,
    p_name: input.name,
    p_notes: input.notes,
    p_archived: input.archived,
    p_show_ids: input.showIds,
  });
  if (error) throw new Error(error.message || 'The project could not be saved.');
  return interpretSalesProjects(data);
}

export async function deleteSalesProject(id: string): Promise<SalesProject[]> {
  const { data, error } = await supabase.rpc('sales_project_delete', { p_id: id });
  if (error) throw new Error(error.message || 'The project could not be deleted.');
  return interpretSalesProjects(data);
}

export async function saveProjectExpense(input: {
  id: string | null;
  projectId: string;
  description: string;
  category: ProjectExpenseCategory;
  amount: string;
}): Promise<SalesProject[]> {
  const { data, error } = await supabase.rpc('sales_project_expense_set', {
    p_id: input.id,
    p_project_id: input.projectId,
    p_description: input.description,
    p_category: input.category,
    p_amount: input.amount,
  });
  if (error) throw new Error(error.message || 'The project expense could not be saved.');
  return interpretSalesProjects(data);
}

export async function deleteProjectExpense(id: string): Promise<SalesProject[]> {
  const { data, error } = await supabase.rpc('sales_project_expense_delete', { p_id: id });
  if (error) throw new Error(error.message || 'The project expense could not be deleted.');
  return interpretSalesProjects(data);
}

export async function loadSalesSeminars(): Promise<SalesSeminar[]> {
  const { data, error } = await supabase.rpc('sales_seminars_list');
  if (error) throw new Error(error.message || 'Seminars could not be loaded.');
  return interpretSalesSeminars(data);
}

export async function saveSeminarMeta(input: {
  showId: string;
  notes: string | null;
  archived: boolean;
}): Promise<SalesSeminar[]> {
  const { data, error } = await supabase.rpc('show_seminar_meta_set', {
    p_show_id: input.showId,
    p_notes: input.notes,
    p_archived: input.archived,
  });
  if (error) throw new Error(error.message || 'The seminar could not be updated.');
  return interpretSalesSeminars(data);
}

export async function loadSalesLocations(includeArchived = true): Promise<SalesLocation[]> {
  const { data, error } = await supabase.rpc('sales_locations_list', { p_include_archived: includeArchived });
  if (error) throw new Error(error.message || 'Locations could not be loaded.');
  return interpretSalesLocations(data);
}

export async function saveSalesLocation(input: {
  id: string | null;
  name: string;
  notes: string | null;
  archived: boolean;
}): Promise<SalesLocation[]> {
  const { data, error } = await supabase.rpc('sales_location_upsert', {
    p_id: input.id,
    p_name: input.name,
    p_notes: input.notes,
    p_archived: input.archived,
  });
  if (error) throw new Error(error.message || 'The location could not be saved.');
  return interpretSalesLocations(data);
}

export async function deleteSalesLocation(id: string): Promise<SalesLocation[]> {
  const { data, error } = await supabase.rpc('sales_location_delete', { p_id: id });
  if (error) throw new Error(error.message || 'The location could not be deleted.');
  return interpretSalesLocations(data);
}
