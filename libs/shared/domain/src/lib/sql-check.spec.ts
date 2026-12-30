import { checkSql } from './sql-check';

const kind = (sql: string) => checkSql(sql).kind;

it('tells reading from changing', () => {
  expect(checkSql(' -- all\nselect 1 ; ')).toEqual({ kind: 'read', sql: 'select 1' });
  expect(kind("with x as (select ';' ) select * from x")).toBe('read');
  expect(checkSql('update rooms set name = $$a;b$$ where id = 1')).toMatchObject({ kind: 'write', action: 'update' });
  expect(checkSql('TRUNCATE rooms')).toEqual({ kind: 'write', action: 'truncate', sql: 'delete from rooms where true' });
});

it.each(['', 'drop table rooms', 'insert into rooms values (1)', 'select 1; delete from rooms', 'delete from rooms', "update rooms set name = 'where'", 'update rooms set name = (select 1 where true)', 'delete from rooms where id = 1 returning *', 'truncate rooms cascade'])('refuses: %s', (sql) => {
  expect(kind(sql)).toBe('refused');
});
