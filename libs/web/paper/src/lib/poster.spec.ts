import { codeOf } from './poster';

describe('the code on the poster', () => {
  it('has the three corner marks a camera looks for, and room for a long address', async () => {
    for (const address of ['https://clinic.example/c/demo', `https://clinic.example/c/${'a'.repeat(60)}`]) {
      const { size, dark } = await codeOf(address);
      const corner = (top: number, left: number) => [0, 1, 2, 3, 4, 5, 6].map((r) => [0, 1, 2, 3, 4, 5, 6].map((c) => (dark(top + r, left + c) ? '#' : '.')).join(''));
      const mark = ['#######', '#.....#', '#.###.#', '#.###.#', '#.###.#', '#.....#', '#######'];
      expect(corner(0, 0)).toEqual(mark);
      expect(corner(0, size - 7)).toEqual(mark);
      expect(corner(size - 7, 0)).toEqual(mark);
    }
  });
  it('is another one for another clinic', async () => {
    const all = async (slug: string) => { const { size, dark } = await codeOf(`https://clinic.example/c/${slug}`); return Array.from({ length: size * size }, (_, i) => +dark(Math.floor(i / size), i % size)).join(''); };
    expect(await all('north')).not.toBe(await all('south'));
  });
});
