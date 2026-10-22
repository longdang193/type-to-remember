import { describe, expect, it } from 'vitest';
import { isOptedIn, optInReason } from './optin';
import type { OptInSource } from './optin';

describe('opt-in detection', () => {
	const cases: [string, OptInSource, 'property' | 'tag' | null][] = [
		['nothing', {}, null],
		['null sources', { frontmatter: null, tags: null }, null],
		['property true', { frontmatter: { 'type-to-remember': true } }, 'property'],
		['property "true"', { frontmatter: { 'type-to-remember': 'true' } }, 'property'],
		['property "Yes"', { frontmatter: { 'type-to-remember': ' Yes ' } }, 'property'],
		['property false', { frontmatter: { 'type-to-remember': false } }, null],
		['property "false"', { frontmatter: { 'type-to-remember': 'false' } }, null],
		['property empty', { frontmatter: { 'type-to-remember': null } }, null],
		['property number 1 is not true-like', { frontmatter: { 'type-to-remember': 1 } }, null],
		['other property', { frontmatter: { remember: true } }, null],
		['tag', { tags: ['#remember'] }, 'tag'],
		['tag, different case', { tags: ['#Remember'] }, 'tag'],
		['nested tag', { tags: ['#remember/networking'] }, 'tag'],
		['tag among others', { tags: ['#work', '#remember', '#x'] }, 'tag'],
		['near-miss tag', { tags: ['#remembered'] }, null],
		['other nested tag', { tags: ['#notremember/x'] }, null],
		['property wins over tag', { frontmatter: { 'type-to-remember': true }, tags: ['#remember'] }, 'property'],
		['false property still allows the tag', { frontmatter: { 'type-to-remember': false }, tags: ['#remember'] }, 'tag'],
	];
	it.each(cases)('%s', (_name, source, reason) => {
		expect(optInReason(source)).toBe(reason);
		expect(isOptedIn(source)).toBe(reason !== null);
	});
});
