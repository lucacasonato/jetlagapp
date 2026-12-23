import sys, collections
sys.path.insert(0, sys.argv[1])
from tasks import TASKS, MILESTONES, STREAMS, LANES

T = {t[0]: dict(id=t[0], lane=t[1], size=t[2], title=t[3], spec=t[4], done=t[5], deps=list(t[6])) for t in TASKS}
assert len(T) == len(TASKS), "duplicate ids"
for t in T.values():
    for d in t["deps"]:
        assert d in T, f"{t['id']} depends on unknown {d}"
    assert t["lane"] in LANES, t["id"]
    assert t["size"] in ("S", "M", "L"), t["id"]
for m in MILESTONES:
    for d in m[3]:
        assert d in T, f"milestone {m[0]} unknown {d}"

order, state = [], {}
def visit(n, stack=()):
    if state.get(n) == 2: return
    if state.get(n) == 1: raise SystemExit("cycle: " + " -> ".join(stack + (n,)))
    state[n] = 1
    for d in T[n]["deps"]: visit(d, stack + (n,))
    state[n] = 2; order.append(n)
for n in sorted(T): visit(n)

anc = {}
for n in order:
    s = set()
    for d in T[n]["deps"]:
        s |= {d} | anc[d]
    anc[n] = s
for n in order:
    T[n]["deps"] = [d for d in T[n]["deps"] if not any(d in anc[o] for o in T[n]["deps"] if o != d)]

wave = {}
for n in order:
    wave[n] = 1 + max([wave[d] for d in T[n]["deps"]], default=0)
nwaves = max(wave.values())

rank = {"S": 0, "M": 1, "L": 2}
cp = [max((n for n in T if wave[n] == nwaves), key=lambda n: rank[T[n]["size"]])]
while T[cp[-1]]["deps"]:
    cp.append(max(T[cp[-1]]["deps"], key=lambda d: (wave[d], rank[T[d]["size"]])))
cp.reverse()

out = []
w = out.append
w(open(sys.argv[2]).read().rstrip() + "\n")

w("\n## 4. Milestones\n")
w("A milestone is reached when its gate tasks, the gate tasks of every earlier milestone, and everything they depend on are done. **Wave** is the earliest wave (§7) in which that can happen.\n")
w("| Milestone | Meaning | Gate tasks | Tasks included | Wave |")
w("|---|---|---|---|---|")
cum = []
for mid, name, meaning, gates in MILESTONES:
    cum = cum + list(gates)
    inc = set()
    for g in cum: inc |= {g} | anc[g]
    w(f"| **{mid} {name}** | {meaning} | {', '.join(f'`{g}`' for g in gates)} | {len(inc)} | {max(wave[g] for g in cum)} |")

w("\n## 5. Lanes\n")
w("Each task belongs to a lane: a stream of related work owned by one agent session (or one engineer), so context stays together. Whoever builds the questions engine also builds powerups and curses. A lane works through its tasks as their dependencies complete. More agents can work in one lane at once by taking tasks from the same wave, at the cost of shared context.\n")
w("| Lane | Tasks | S / M / L | Waves active |")
w("|---|---|---|---|")
for lane, name in LANES.items():
    ids = [n for n in order if T[n]["lane"] == lane]
    c = collections.Counter(T[n]["size"] for n in ids)
    ws = sorted({wave[n] for n in ids})
    w(f"| **{name}** | {len(ids)} | {c['S']} / {c['M']} / {c['L']} | {ws[0]}–{ws[-1]} |")
c = collections.Counter(t["size"] for t in T.values())
w(f"\nTotal: {len(T)} tasks ({c['S']} S, {c['M']} M, {c['L']} L) in {nwaves} waves.\n")

w("\n## 6. Tasks\n")
w("**Size** is scope, not time: S is one focused change, M is one module or feature, L is a subsystem slice with several parts. **Needs** lists the tasks that must be merged before this one starts. **Wave** is the earliest wave the task can run in (§7).\n")
for code, name in STREAMS.items():
    ids = sorted([n for n in T if n.split("-")[0] == code], key=lambda n: (wave[n], n))
    if not ids: continue
    w(f"\n### {code} — {name}\n")
    w("| ID | Task | Lane | Size | Spec | Done when | Needs | Wave |")
    w("|---|---|---|---|---|---|---|---|")
    for n in ids:
        t = T[n]
        deps = ", ".join(f"`{d}`" for d in t["deps"]) or "—"
        w(f"| `{n}` | {t['title']} | {LANES[t['lane']]} | {t['size']} | {t['spec']} | {t['done']} | {deps} | {wave[n]} |")

w("\n## 7. Waves and critical path\n")
w("A wave is the set of tasks whose dependencies are all done by the end of the previous wave. Every task in a wave can run in parallel, so the wave width is the most agents that can usefully work at once at that point. Nothing can finish in fewer waves than the critical path.\n")
w(f"**Critical path** ({len(cp)} waves):\n")
w(" → ".join(f"`{n}`" for n in cp) + "\n")
w("```mermaid\nflowchart LR")
for n in cp:
    w(f'  {n.replace("-","_")}["{n}<br/>{T[n]["title"]} ({T[n]["size"]})"]')
for a, b in zip(cp, cp[1:]):
    w(f'  {a.replace("-","_")} --> {b.replace("-","_")}')
w("```\n")
w("| Wave | Width | Tasks |")
w("|---|---|---|")
for k in range(1, nwaves + 1):
    ids = sorted(n for n in T if wave[n] == k)
    w(f"| {k} | {len(ids)} | {', '.join(f'`{n}`' for n in ids)} |")

w("\n## 8. Dependency graphs\n")
w("One graph per workstream. Tasks from other workstreams that it depends on have dashed borders.\n")
for code, name in STREAMS.items():
    ids = [n for n in order if n.split("-")[0] == code]
    if not ids: continue
    ext = sorted({d for n in ids for d in T[n]["deps"] if d.split("-")[0] != code})
    w(f"\n### {code}\n")
    w("```mermaid\nflowchart LR")
    w("  classDef ext stroke-dasharray: 5 5")
    for e in ext:
        w(f'  {e.replace("-","_")}["{e}"]:::ext')
    for n in ids:
        w(f'  {n.replace("-","_")}["{n}<br/>{T[n]["title"]}"]')
    for n in ids:
        for d in T[n]["deps"]:
            w(f'  {d.replace("-","_")} --> {n.replace("-","_")}')
    w("```")

w("\n### Workstream overview\n")
w("Each edge means tasks in one workstream depend on tasks in another. The label is the number of such dependencies.\n")
cnt = collections.Counter()
for n in T:
    for d in T[n]["deps"]:
        a, b = d.split("-")[0], n.split("-")[0]
        if a != b: cnt[(a, b)] += 1
w("```mermaid\nflowchart LR")
for code in STREAMS:
    w(f'  {code}["{code}"]')
for (a, b), c in sorted(cnt.items()):
    w(f"  {a} -- {c} --> {b}")
w("```\n")

open(sys.argv[3], "w").write("\n".join(out) + "\n")
print("tasks", len(T), "waves", nwaves, "cp", len(cp))
