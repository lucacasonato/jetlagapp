// Deleting and archiving maps from the Maps tab and from a map's page. The
// controllers take a fake api, so nothing here reaches the network.
import { ApiProblemError } from "@jetlag/client";
import { loadTemporal } from "@jetlag/time";
import { expect, test, vi } from "vitest";
import { takeMapNotice } from "./map-notice.ts";
import { MapDetailController, MapsListController } from "./maps.ts";

await loadTemporal();

const map = (id: string, title: string, published: boolean) => ({
  id,
  ownerId: "usr_a",
  mine: true,
  title,
  description: null,
  visibility: "private" as const,
  recommendedSize: null,
  forkedFrom: null,
  draftRevision: 1,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
  latestVersion: published
    ? {
      id: `mv_${"0".repeat(64)}`,
      number: 1,
      lifecycle: "current" as const,
      publishedAt: "2026-12-02T00:00:00.000Z",
    }
    : null,
});

const problem = (code: string) =>
  new ApiProblemError({
    type: "x",
    status: 409,
    code,
    params: {},
    requestId: "r",
  } as never);

function listApi(remove: ReturnType<typeof vi.fn>) {
  return {
    maps: {
      list: vi.fn(() =>
        Promise.resolve({
          items: [map("m1", "Draft", false), map("m2", "Published", true)],
          nextCursor: null,
        })
      ),
      delete: remove,
    },
  } as never;
}

test("a deleted map leaves the list with a note, an archived one says so", async () => {
  const remove = vi.fn()
    .mockResolvedValueOnce({ mapId: "m1", outcome: "deleted" })
    .mockResolvedValueOnce({ mapId: "m2", outcome: "archived" });
  const list = new MapsListController({
    api: listApi(remove),
    navigate: () => {},
  });
  await list.load();

  await list.remove("m1");
  expect(remove).toHaveBeenCalledWith({ mapId: "m1" });
  let model = list.model;
  if (model.kind !== "ready") throw new Error("not ready");
  expect(model.maps.map((m) => m.id)).toEqual(["m2"]);
  expect(model.notice?.key).toBe("maps.remove.notice.deleted");
  expect(model.removing).toBeUndefined();

  await list.remove("m2");
  model = list.model;
  if (model.kind !== "ready") throw new Error("not ready");
  expect(model.maps).toEqual([]);
  expect(model.notice?.key).toBe("maps.remove.notice.archived");
  list.dismiss();
  expect(list.model.kind === "ready" && list.model.notice).toBeUndefined();
});

test("a refused delete keeps the map and says why", async () => {
  const remove = vi.fn()
    .mockRejectedValueOnce(problem("map.build_running"))
    .mockRejectedValueOnce(new Error("offline"));
  const list = new MapsListController({
    api: listApi(remove),
    navigate: () => {},
  });
  await list.load();

  await list.remove("m1");
  let model = list.model;
  if (model.kind !== "ready") throw new Error("not ready");
  expect(model.maps).toHaveLength(2);
  expect(model.removeFailed?.key).toBe("error.map.build_running");
  expect(model.removing).toBeUndefined();

  await list.remove("m1");
  model = list.model;
  if (model.kind !== "ready") throw new Error("not ready");
  expect(model.removeFailed?.key).toBe("maps.remove.failed");
});

test("one delete at a time", async () => {
  let release: (value: unknown) => void = () => {};
  const remove = vi.fn(() => new Promise((resolve) => (release = resolve)));
  const list = new MapsListController({
    api: listApi(remove),
    navigate: () => {},
  });
  await list.load();
  const first = list.remove("m1");
  await list.remove("m2");
  expect(remove).toHaveBeenCalledTimes(1);
  release({ mapId: "m1", outcome: "deleted" });
  await first;
});

function detailApi(remove: ReturnType<typeof vi.fn>, published: boolean) {
  return {
    maps: {
      get: vi.fn(() => Promise.resolve(map("m2", "Monaco", published))),
      versions: { list: vi.fn(() => Promise.resolve({ items: [] })) },
      delete: remove,
    },
  } as never;
}

test("the map's page leaves for the list after a delete, with a note for it", async () => {
  const remove = vi.fn().mockResolvedValue({
    mapId: "m2",
    outcome: "archived",
  });
  const detail = new MapDetailController({
    api: detailApi(remove, true),
    mapId: "m2",
  });
  await detail.load();
  await detail.remove();
  expect(detail.model.kind).toBe("removed");
  const notice = takeMapNotice();
  expect(notice?.key).toBe("maps.remove.notice.archived");
  expect(takeMapNotice()).toBeUndefined();
});

test("a delete that fails keeps the page and shows the problem", async () => {
  const remove = vi.fn().mockRejectedValue(problem("map.build_running"));
  const detail = new MapDetailController({
    api: detailApi(remove, false),
    mapId: "m2",
  });
  await detail.load();
  await detail.remove();
  const model = detail.model;
  if (model.kind !== "ready") throw new Error("not ready");
  expect(model.removing).toBe(false);
  expect(model.problem?.key).toBe("error.map.build_running");
  expect(takeMapNotice()).toBeUndefined();
});
