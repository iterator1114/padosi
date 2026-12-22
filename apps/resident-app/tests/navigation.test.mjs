import test from 'node:test'
import assert from 'node:assert/strict'
import { ids, navigate, screens, translate, resident, worker } from '../src/routes.ts'
test('Every numbered design has a route or an embedded section', () => {
  for (let i = 1; i <= 55; i++) {
    const prefix = String(i).padStart(2, '0')
    if (i === 11) assert.match(screens['06'], /RES-11/)
    else
      assert.ok(
        ids.some((id) => id.startsWith(prefix)),
        prefix,
      )
  }
  for (let i = 4; i <= 14; i++) assert.ok(screens['W' + String(i).padStart(2, '0')])
  assert.equal(ids.length, 92)
  for (const id of ids) for (const lang of [true, false]) assert.ok(translate(screens[id], lang).length)
})
test('Both tab bars return to their own home', () => {
  for (const tabs of [resident, worker])
    for (const tab of tabs.slice(1)) {
      const stack = navigate([tabs[0]], tab)
      assert.deepEqual(stack, [tabs[0], tab])
      assert.deepEqual(navigate(stack, tabs[0]), [tabs[0]])
    }
})
test('Returns to the earlier bill without duplicating the history', () => {
  let stack = ['14', '28', '29', '29b', '30c']
  assert.deepEqual(navigate(stack, '29b'), stack.slice(0, 4))
  assert.deepEqual(navigate(stack, '28'), ['14', '28'])
})
test('Switching role and logging out clear old screens', () => {
  assert.deepEqual(navigate(['14', '23'], 'W09'), ['W09'])
  assert.deepEqual(navigate(['W09', 'W12'], '14'), ['14'])
  assert.deepEqual(navigate(['14', '23'], '01b'), ['01b'])
})
test('Transient screens are removed from the back stack', () => {
  assert.deepEqual(navigate(['01b', '02', '03'], '03r'), ['01b', '02', '03r'])
  assert.deepEqual(navigate(['14', '35', '36-loading'], '36'), ['14', '35', '36'])
})
