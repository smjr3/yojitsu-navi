/**
 * 人・チーム・案件の名前から詳細画面へのリンク（SPEC §187）。
 * 名前が出ている所はどこでも押せるようにし、チーム名は必ずチーム詳細へ行く（一覧には行かない）。
 * 期間・単位などは覚えた値で開くので付けない（store.href と同じ）。表の 1 マスごとに作るので h() で作る（§107）
 */
import { h } from "./dom.js";

const q = (v) => encodeURIComponent(v);

export const memberHref = (id) => `./member?id=${q(id)}`;
export const teamHref = (id) => `./team?id=${q(id)}`;
export const contractHref = (id) => `./contract?id=${q(id)}`;
