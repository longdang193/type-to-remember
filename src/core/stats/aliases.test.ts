import { describe, expect, it } from 'vitest';
import { buildAliasResolver, isPathAlias } from './aliases';
import type { PathAlias } from './aliases';

const day = (n: number): number => Date.UTC(2026, 9, n);
const file = (from: string, to: string, at: number): PathAlias => ({ from, to, folder: false, at });
const folder = (from: string, to: string, at: number): PathAlias => ({ from, to, folder: true, at });

describe('buildAliasResolver', () => {
	it('leaves a path alone when nothing was renamed', () => {
		expect(buildAliasResolver([])('A.md', day(1))).toBe('A.md');
	});
	it('maps a renamed file, but only for sessions before the rename', () => {
		const resolve = buildAliasResolver([file('Old.md', 'New.md', day(10))]);
		expect(resolve('Old.md', day(5))).toBe('New.md');
		expect(resolve('Old.md', day(15))).toBe('Old.md'); // a later note that reused the name
	});
	it('follows a chain of renames in order', () => {
		const resolve = buildAliasResolver([file('b.md', 'c.md', day(20)), file('a.md', 'b.md', day(10))]);
		expect(resolve('a.md', day(1))).toBe('c.md');
		expect(resolve('a.md', day(15))).toBe('a.md');
		expect(resolve('b.md', day(15))).toBe('c.md');
	});
	it('maps everything under a renamed folder, including nested notes', () => {
		const resolve = buildAliasResolver([folder('Work', 'Job', day(10))]);
		expect(resolve('Work/Plan.md', day(1))).toBe('Job/Plan.md');
		expect(resolve('Work/Deep/Plan.md', day(1))).toBe('Job/Deep/Plan.md');
		expect(resolve('Workshop/Plan.md', day(1))).toBe('Workshop/Plan.md');
	});
	it('handles a folder rename followed by a file rename inside it', () => {
		const resolve = buildAliasResolver([folder('A', 'B', day(10)), file('B/x.md', 'B/y.md', day(20))]);
		expect(resolve('A/x.md', day(1))).toBe('B/y.md');
	});
	it('cannot loop, even for a swap', () => {
		const resolve = buildAliasResolver([file('a.md', 'b.md', day(10)), file('b.md', 'a.md', day(11))]);
		expect(resolve('a.md', day(1))).toBe('a.md');
	});
});

describe('isPathAlias', () => {
	it('accepts a complete alias and rejects the rest', () => {
		expect(isPathAlias(file('a', 'b', 1))).toBe(true);
		expect(isPathAlias({ from: 'a', to: 'b' })).toBe(false);
		expect(isPathAlias(null)).toBe(false);
		expect(isPathAlias('x')).toBe(false);
	});
});
