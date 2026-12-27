import { expect, test } from 'bun:test';
import { DOCKED_QUERY, GroupListMode } from './group-list.js';

test('the group list has three modes', () => {
	expect(GroupListMode.Auto).toBe(0);
	expect(GroupListMode.Open).toBe(1);
	expect(GroupListMode.Closed).toBe(2);
});

test('the docked query matches the documented breakpoint', () => {
	expect(DOCKED_QUERY).toBe('(min-width: 86rem)');
});
