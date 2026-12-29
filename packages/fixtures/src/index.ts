// @jetlag/fixtures: typed, deterministic fixtures for the gallery and tests
// (04 §6.5). Pure TypeScript, no UI. Catalog fixtures are generated from
// @jetlag/rules and carry message keys, never display text (V2-6).
//
// Temporal must exist before a fixture function runs: `await loadTemporal()`
// from @jetlag/time first.
export { FixtureRng } from "./seed.ts";
export {
  type FixturePhotos,
  fixturePhotos,
  type FixturePictures,
  fixturePictures,
  fixtureStaticMap,
  type FixtureThumb,
  fixtureThumbs,
} from "./media.ts";
export {
  dstTransitionDays,
  FIXTURE_TIME_ZONE,
  fixtureClock,
  fixtureEpoch,
  fixtureEpochZoned,
} from "./time.ts";
export type {
  AvatarSpec,
  FixtureMembership,
  FixtureRoom,
  FixtureTeam,
  FixtureUser,
  NameScript,
  RoomFixture,
  RoomSettings,
  TeamColorSlot,
} from "./model.ts";
export { TEAM_COLOR_SLOTS } from "./model.ts";
export {
  avatarSvg,
  EDGE_CASE_NAMES,
  fixtureUsers,
  makeEdgeCaseUsers,
  makeUser,
  makeUsers,
} from "./people.ts";
export {
  defaultRoomSettings,
  makeRoom,
  ROOM_VARIANTS,
  roomVariant,
} from "./rooms.ts";
export type { MakeRoomOptions, RoomVariantName } from "./rooms.ts";
export {
  allQuestions,
  allQuestionsInRooms,
  categoriesForSize,
  categoryKeys,
  questionFixture,
  questionInRoom,
  questionKeys,
  questionsBySize,
  questionsOfCategory,
} from "./questions.ts";
export type {
  CategoryKeys,
  QuestionFixture,
  QuestionInRoom,
  QuestionKeys,
} from "./questions.ts";
export {
  allCards,
  allCardsInRooms,
  cardFixture,
  cardInRoom,
  cardKeys,
  cardsOfKind,
} from "./cards.ts";
export type { CardFixture, CardInRoom, CardKeys, MessageArg } from "./cards.ts";
export { FIXTURE_MAP_SEED, loadFixtureMap, loadSmallMap } from "./map.ts";
export type { FixtureMap, MapGenerator, SyntheticPreset } from "./map.ts";
export { loadRealMap, REAL_MAP_PINS } from "./real-map.ts";
export type { RealFixtureMap, RealMapName, RealMapReader } from "./real-map.ts";
export {
  FIX_INTERVAL_SECONDS,
  fixtureRoute,
  fixtureRoutes,
  generateRoutes,
  parseGpx,
  renderRouteData,
  ROUTE_DATA,
  routeFromData,
  routeGpx,
  toGpx,
} from "./routes/index.ts";
export type {
  FixtureRoute,
  RouteData,
  RouteKind,
  RouteWaypoint,
} from "./routes/index.ts";
export {
  ALL_GAME_STATES,
  allGameStates,
  approveResumeAsHider,
  claimFound,
  confirmDayStart,
  confirmFound,
  CURSE_STATES,
  declareEndGame,
  declareStation,
  detectEndGame,
  disputeFound,
  endGameDay,
  endHidingPeriod,
  FIXTURE_STATION_IDS,
  FIXTURE_STATIONS,
  GAME_STATES,
  gameConfigOf,
  GameDriver,
  gameState,
  hideAndSeek,
  hostStartDay,
  makeGame,
  pauseGame,
  playRun,
  QUESTION_STATES,
  roam,
  rosterOf,
  runOutDay,
  runSettingsOf,
  scoreRun,
  startGame,
  startHiding,
  stationPort,
  throughRest,
  waitForNextDay,
} from "./games.ts";
export type {
  AnyGameStateName,
  GameFixture,
  GameStateName,
  GameStateSpec,
  GameStep,
  MakeGameOptions,
} from "./games.ts";
