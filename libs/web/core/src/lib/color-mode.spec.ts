import { TestBed } from '@angular/core/testing';
import { beforeEach, expect, it } from 'vitest';
import { ColorMode } from './color-mode';

beforeEach(() => localStorage.clear());

it('starts as the page was designed, and then remembers what the person chose', () => {
  const mode = TestBed.inject(ColorMode);
  TestBed.tick();
  expect(document.documentElement.dataset['mode']).toBeUndefined();
  mode.designed.set(true);
  TestBed.tick();
  expect(document.documentElement.dataset['mode']).toBe('dark');
  mode.toggle();
  TestBed.tick();
  expect(document.documentElement.dataset['mode']).toBeUndefined();
  mode.toggle();
  mode.designed.set(false);
  expect([mode.dark(), localStorage.getItem('rc-mode')]).toEqual([true, 'dark']);
});
