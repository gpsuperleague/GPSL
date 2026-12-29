/**
 * Learning GPSL — composed handbook sections.
 * Edit individual modules; this file only assembles order + intro meta.
 */

import { SECTION_WAITING_ROOM } from "./waiting_room.js?v=20261208-preclub-browse";
import { SECTION_NAVIGATION } from "./navigation.js?v=20261110-handbook-wire";
import {
  SECTION_MY_CLUB,
  SECTION_FINANCES,
  SECTION_EXPECTATIONS,
} from "./club_pages.js?v=20261229-fill-month";
import { SECTION_SQUAD, SECTION_MANAGERS } from "./squad_managers.js?v=20261129-jan-3-seasons";
import { SECTION_MEDICAL } from "./medical.js?v=20261208-training-ground";
import { SECTION_TRANSFERS, SECTION_AUCTIONS } from "./transfers_auctions.js?v=20261110-handbook-rules";
import {
  SECTION_MATCHDAY_CHECKLIST,
  SECTION_MATCH_SCHEDULING,
  SECTION_MATCHDAY,
} from "./fixtures_results.js?v=20261229-checkin-waive";
import { SECTION_DISCIPLINE } from "./discipline.js?v=20261220-break-april";
import { SECTION_LEAGUE, SECTION_INTERNATIONAL } from "./league_world.js";
import {
  SECTION_OWNERS,
  SECTION_CENTRAL_BANK,
  SECTION_SEASON,
  SECTION_RECENT,
  SECTION_HELP,
} from "./reference.js?v=20261229-checkin-waive";
import { SECTION_NOTIFICATIONS } from "./notifications.js?v=20261209-per-device";

export const LEARNING_GPSL_META_HTML = `A guide for new and returning owners &mdash; how the site works, where to go, and the main league rules
  you need day to day. <b>Brand new?</b> Open the
  <a href="welcome_gpsl.html">welcome pack</a> then
  <a href="join_gpsl.html">apply to join</a>.
  <b>No club yet?</b> Start with
  <a href="#waiting-room">The Waiting Room</a>, your
  <a href="waiting_list.html">waiting list</a> place, and
  <a href="awaiting_club.html">Owner details</a>.
  Once you have a club, most actions start from your
  <a href="inbox.html">Inbox</a> or the <a href="dashboard.html">Dashboard</a>.
  Deadlines, fines, and points: <a href="#discipline">Discipline &amp; fines</a>.
  Chat tags on your phone or PC: <a href="#browser-alerts">Browser &amp; phone alerts</a>.`;

/** @type {{ id: string, title: string, blocks: object[] }[]} */
export const LEARNING_GPSL_SECTIONS = [
  SECTION_WAITING_ROOM,
  SECTION_NAVIGATION,
  SECTION_MY_CLUB,
  SECTION_FINANCES,
  SECTION_EXPECTATIONS,
  SECTION_SQUAD,
  SECTION_MANAGERS,
  SECTION_MEDICAL,
  SECTION_TRANSFERS,
  SECTION_AUCTIONS,
  SECTION_MATCHDAY_CHECKLIST,
  SECTION_MATCH_SCHEDULING,
  SECTION_MATCHDAY,
  SECTION_DISCIPLINE,
  SECTION_LEAGUE,
  SECTION_INTERNATIONAL,
  SECTION_OWNERS,
  SECTION_CENTRAL_BANK,
  SECTION_SEASON,
  SECTION_NOTIFICATIONS,
  SECTION_RECENT,
  SECTION_HELP,
];
