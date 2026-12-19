import { apartmentView, type ApartmentState } from './model.ts';

export type ApartmentView = ReturnType<typeof apartmentView>;

export function projectApartmentView(state: ApartmentState): ApartmentView {
  return apartmentView(state);
}

export const view = projectApartmentView;
