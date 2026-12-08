import type { Handover } from '@crate-planner/domain';
import type { EventInput, EventRecord } from '../../lib/api/types.js';

/** The event form as the inputs hold it: empty strings instead of null, ids for the two references */
export interface EventForm {
  name: string;
  defaultLocation: string;
  defaultInvoiceRecipient: string;
  defaultContactName: string;
  defaultContactPhone: string;
  defaultHandover: Handover;
  defaultSupplierId: string;
  referenceEventId: string;
  active: boolean;
}

export const emptyEventForm = (): EventForm => ({
  name: '',
  defaultLocation: '',
  defaultInvoiceRecipient: '',
  defaultContactName: '',
  defaultContactPhone: '',
  defaultHandover: 'delivery',
  defaultSupplierId: '',
  referenceEventId: '',
  active: true,
});

export const formFromEvent = (event: EventRecord): EventForm => ({
  name: event.name,
  defaultLocation: event.defaultLocation ?? '',
  defaultInvoiceRecipient: event.defaultInvoiceRecipient ?? '',
  defaultContactName: event.defaultContactName ?? '',
  defaultContactPhone: event.defaultContactPhone ?? '',
  defaultHandover: event.defaultHandover,
  defaultSupplierId: event.defaultSupplierId ?? '',
  referenceEventId: event.referenceEventId ?? '',
  active: event.active,
});

export function toEventInput(form: EventForm): EventInput {
  const optional = (value: string) => value.trim() || null;
  return {
    name: form.name.trim(),
    defaultLocation: optional(form.defaultLocation),
    defaultInvoiceRecipient: optional(form.defaultInvoiceRecipient),
    defaultContactName: optional(form.defaultContactName),
    defaultContactPhone: optional(form.defaultContactPhone),
    defaultHandover: form.defaultHandover,
    defaultSupplierId: form.defaultSupplierId || null,
    referenceEventId: form.referenceEventId || null,
    active: form.active,
  };
}
