import type { Contact } from './contacts.js';
import type { Locale, MessageKey } from './i18n/index.js';

/**
 * The fields shown in a contact's details dialog, in order, and (in the same order) as the columns of
 * the CSV/Excel/PDF export. To show a new contact field later: add it here, give it a label below, and
 * (if it needs special display) a case in ContactDetailsDialog.
 */
export enum ContactField {
	Group = 'group',
	Label = 'label',
	Subgroup = 'subgroup',
	PhoneNumber = 'phone-number',
	Description = 'description',
	Fields = 'fields',
	Added = 'added'
}

/** Each field's label, as a message (see #lib/i18n). */
export const CONTACT_FIELD_LABELS: Record<ContactField, MessageKey> = {
	[ContactField.Group]: 'field.group',
	[ContactField.Label]: 'field.label',
	[ContactField.Subgroup]: 'field.subgroup',
	[ContactField.PhoneNumber]: 'field.phoneNumber',
	[ContactField.Description]: 'field.description',
	[ContactField.Fields]: 'field.fields',
	[ContactField.Added]: 'field.added'
};

/**
 * The value of a field as plain text ("" when empty). Dates are written the way `locale` writes them,
 * in `timeZone` when given (the browser omits it: its own timezone; exports pass the browser's timezone).
 */
export function contactFieldText(contact: Contact, field: ContactField, locale: Locale, timeZone?: string): string {
	switch (field) {
		case ContactField.Group:
			return contact.groupName;
		case ContactField.Label:
			return contact.label;
		case ContactField.Subgroup:
			return contact.subgroup;
		case ContactField.PhoneNumber:
			return contact.phoneNumber;
		case ContactField.Description:
			return contact.description;
		case ContactField.Fields:
			return contact.fields.map((custom) => `${custom.name}: ${custom.value}`).join('\n');
		case ContactField.Added:
			return new Date(contact.createdAt).toLocaleDateString(locale, {
				dateStyle: 'long',
				...(timeZone ? { timeZone } : {})
			});
	}
}
