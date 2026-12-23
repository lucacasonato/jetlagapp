# Work breakdown source

`plan/06_work_breakdown.md` is generated. Edit `tasks.py` (tasks, lanes,
milestones) or `head.md` (the prose in §1–3), then regenerate:

```sh
python3 plan/wbs/gen.py plan/wbs plan/wbs/head.md plan/06_work_breakdown.md
```

The script fails on unknown dependencies and cycles.
