import { describe, expect, it } from 'vitest';
import { orderTree, type TemplateNode } from '../../src/domain/workouts';
import { validateNodes } from '../../src/db/repo/workouts';
import { nodeOps } from '../../src/ui/WorkoutBuilder';

const names = (ns: TemplateNode[]) => orderTree(ns, (n) => n.key, (n) => n.parentKey).map((x) => `${'  '.repeat(x.depth)}${x.item.name}`);
const base = { drillId: null, category: null, setSize: 10, statFields: [] as TemplateNode['statFields'] };

describe('workout builder tree ops (create / rename / reorder / duplicate / delete)', () => {
  it('works on drills and sub-drills and always yields a valid template', () => {
    let ns: TemplateNode[] = [];
    ns = nodeOps.add(ns, { ...base, parentKey: null, name: 'A' });
    ns = nodeOps.add(ns, { ...base, parentKey: null, name: 'B' });
    const a = ns[0]!.key;
    ns = nodeOps.add(ns, { ...base, parentKey: a, name: 'a1' });
    ns = nodeOps.add(ns, { ...base, parentKey: a, name: 'a2' });
    expect(names(ns)).toEqual(['A', '  a1', '  a2', 'B']);
    ns = nodeOps.patch(ns, a, { name: 'Alpha', category: 'three', setSize: 15, statFields: ['rpe'] });
    ns = nodeOps.move(ns, ns.find((n) => n.name === 'a2')!.key, -1);
    ns = nodeOps.move(ns, ns.find((n) => n.name === 'B')!.key, -1);
    expect(names(ns)).toEqual(['B', 'Alpha', '  a2', '  a1']);
    ns = nodeOps.duplicate(ns, a);
    expect(names(ns)).toEqual(['B', 'Alpha', '  a2', '  a1', 'Alpha (copy)', '  a2', '  a1']);
    ns = nodeOps.duplicate(ns, ns.find((n) => n.name === 'B')!.key); // inserted right after B
    expect(names(ns)[1]).toBe('B (copy)');
    ns = nodeOps.remove(ns, a);
    expect(names(ns)).toEqual(['B', 'B (copy)', 'Alpha (copy)', '  a2', '  a1']);
    expect(() => validateNodes(ns)).not.toThrow();
    expect(nodeOps.move(ns, ns.find((n) => n.name === 'B')!.key, -1)).toEqual(ns); // can't move past top
  });
});
