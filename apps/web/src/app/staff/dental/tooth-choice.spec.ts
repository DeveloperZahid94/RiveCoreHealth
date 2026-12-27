import { ToothChoice } from './tooth-choice';

it('adds and takes away teeth and surfaces, and keeps surfaces in their order', () => {
  const c = new ToothChoice();
  c.toggle(16);
  c.toggle(26);
  c.toggle(16);
  c.flip('O');
  c.flip('M');
  expect([c.teeth(), c.surfaces()]).toEqual([[26], ['M', 'O']]);
  c.clear();
  c.toggle(47);
  expect([c.teeth(), c.surfaces()]).toEqual([[47], []]);
});
