import { expect, test } from 'bun:test';
import type { Contact } from './contacts.js';
import { CONTACT_FIELD_LABELS, ContactField, contactFieldText } from './contact-fields.js';
import { Locale } from './i18n/index.js';

const contact: Contact = {
	id: 1,
	groupName: 'Family',
	subgroup: 'Parents',
	label: 'Zurich',
	phoneNumber: '+41 79 123 45 67',
	description: 'Mum',
	fields: [{ name: 'Email', value: 'a@b.c' }],
	position: 1,
	createdAt: '2026-12-22T23:30:00.000Z',
	updatedAt: '2026-12-22T23:30:00.000Z'
};

test('contactFieldText returns each field as plain text', () => {
	expect(contactFieldText(contact, ContactField.Group, Locale.English)).toBe('Family');
	expect(contactFieldText(contact, ContactField.Label, Locale.English)).toBe('Zurich');
	expect(contactFieldText(contact, ContactField.Subgroup, Locale.English)).toBe('Parents');
	expect(contactFieldText(contact, ContactField.PhoneNumber, Locale.English)).toBe('+41 79 123 45 67');
	expect(contactFieldText(contact, ContactField.Description, Locale.English)).toBe('Mum');
	expect(contactFieldText(contact, ContactField.Fields, Locale.English)).toBe('Email: a@b.c');
	expect(contactFieldText(contact, ContactField.Added, Locale.English, 'UTC')).toBe('December 22, 2026');
});

test('CONTACT_FIELD_LABELS maps every field to a message key', () => {
	for (const field of Object.values(ContactField)) {
		expect(CONTACT_FIELD_LABELS[field]).toMatch(/^field\./);
	}
});
