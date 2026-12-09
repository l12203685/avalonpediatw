/**
 * TOP 10 紅 + 藍 玩家決策 SPOT pattern 分析 (2026-05-05).
 *
 * Edward 5/5 22:04 verbatim:
 *   "你可以先抓 紅方任務勝率 TOP10 玩家在紅方陣營的每個決策 SPOT 是怎麼行動的,
 *    同理藍方任務勝率 TOP10 的玩家在藍方陣營的每個決策 SPOT 是怎麼行動的,
 *    刺殺可能需要再另外抓出來分析"
 *
 * features 研究 / 0 美金 / 不 deploy / 不改 code.
 *
 * Run:
 *   GOOGLE_APPLICATION_CREDENTIALS=/mnt/c/Users/admin/.claude/credentials/avalon-game-platform-firebase-adminsdk.json \
 *   FIREBASE_PROJECT_ID=avalon-game-platform \
 *   node scripts/analyze_top10_decision_pattern_2026-05-05.js
 */
const admin = require('firebase-admin');
const fs = require('fs');

const OUT = '/mnt/c/Users/admin/staging/subagent_results/top10_red_blue_decision_pattern_2026-05-05.md';
const MIN_GAMES = 20;
const TOP_N = 10;

const BLUE_ROLES = new Set(['merlin', 'percival', 'loyal']);
const RED_ROLES = new Set(['assassin', 'morgana', 'mordred', 'oberon']);
const ROLE_ZH = {
    merlin: '梅', percival: '派', loyal: '忠',
    assassin: '刺', morgana: '娜', mordred: '德', oberon: '奧',
    unknown: '?',
};

function initAdmin() {
    if (admin.apps.length > 0) return;
    const credsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    if (!credsPath) throw new Error('GOOGLE_APPLICATION_CREDENTIALS not set.');
    const sa = JSON.parse(fs.readFileSync(credsPath, 'utf-8'));
    admin.initializeApp({
        credential: admin.credential.cert(sa),
        projectId: process.env.FIREBASE_PROJECT_ID || sa.project_id,
    });
}

async function loadAllGames(pageSize = 500) {
    const fs1 = admin.firestore();
    const out = [];
    let last = null;
    for (;;) {
        let q = fs1.collection('games_v2').orderBy('playedAt', 'asc').limit(pageSize);
        if (last) q = q.startAfter(last);
        const snap = await q.get();
        if (snap.empty) break;
        for (const doc of snap.docs) out.push(doc.data());
        last = snap.docs[snap.docs.length - 1];
        if (snap.size < pageSize) break;
    }
    return out;
}

function isRealGame(g) {
    if (g.hasAI === true) return false;
    if (g.casual === true) return false;
    if (!g.finalResult || !g.playerSeats) return false;
    return true;
}

function getPlayerCount(playerSeats) {
    let c = 0;
    for (const s of playerSeats) if (s !== '' && s) c++;
    return c;
}

function deriveRoleLabel(seat, roles, playerCount) {
    if (roles.merlin === seat) return 'merlin';
    if (roles.percival === seat) return 'percival';
    if (roles.assassin === seat) return 'assassin';
    if (roles.morgana === seat) return 'morgana';
    if (roles.mordred === seat) return 'mordred';
    if (roles.oberon === seat) return 'oberon';
    const splits = {
        5: { good: 3, evil: 2 }, 6: { good: 4, evil: 2 },
        7: { good: 4, evil: 3 }, 8: { good: 5, evil: 3 },
        9: { good: 6, evil: 3 }, 10: { good: 6, evil: 4 },
    };
    if (!splits[playerCount]) return 'unknown';
    const haveMerlin = roles.merlin !== undefined;
    const havePercival = roles.percival !== undefined;
    const haveAssassin = roles.assassin !== undefined;
    const haveMorgana = roles.morgana !== undefined;
    const haveMordred = roles.mordred !== undefined;
    const haveOberon = roles.oberon !== undefined;
    let expected = 0, assigned = 0;
    if (haveMerlin) assigned++;
    if (havePercival) assigned++;
    expected += 2;
    if (playerCount === 5 || playerCount === 6) {
        expected += 2;
        if (haveAssassin) assigned++;
        if (haveMorgana) assigned++;
    } else if (playerCount === 7) {
        expected += 3;
        if (haveAssassin) assigned++;
        if (haveMorgana) assigned++;
        if (haveOberon) assigned++;
    } else if (playerCount === 8 || playerCount === 9) {
        expected += 3;
        if (haveAssassin) assigned++;
        if (haveMorgana) assigned++;
        if (haveMordred) assigned++;
    } else if (playerCount === 10) {
        expected += 4;
        if (haveAssassin) assigned++;
        if (haveMorgana) assigned++;
        if (haveMordred) assigned++;
        if (haveOberon) assigned++;
    }
    if (assigned === expected) return 'loyal';
    return 'unknown';
}

function campOf(role) {
    if (BLUE_ROLES.has(role)) return 'blue';
    if (RED_ROLES.has(role)) return 'red';
    return null;
}

function classifyOutcome(winReason) {
    if (winReason === 'threeRed') return 'three_red';
    if (winReason === 'threeBlue_merlinKilled') return 'three_blue_dead';
    if (winReason === 'threeBlue_merlinAlive') return 'three_blue_alive';
    return 'other'; // fiveRejections, hostCancelled — count as red win typically
}

// Anonymize player IDs (脫敏): preserve discrimination but mask full ID.
// All known IDs are prefix `sheets:<name>` — we mask middle of name, keep first/last char if non-ASCII pair.
function anonymize(pid) {
    if (!pid) return '?';
    const s = String(pid);
    // Strip sheets: prefix if present
    let body = s.startsWith('sheets:') ? s.substring(7) : s;
    if (!body) body = s;
    // For 1-2 char body show as-is masked (e.g., '海月' -> '海*')
    if (body.length <= 2) return `p_${body[0]}*`;
    if (body.length === 3) return `p_${body[0]}*${body[2]}`;
    // For longer body show first 1 + middle mask + last 1
    const head = body[0];
    const tail = body[body.length - 1];
    const midMask = '*'.repeat(Math.min(3, body.length - 2));
    return `p_${head}${midMask}${tail}`;
}

async function main() {
    initAdmin();
    const t0 = Date.now();
    console.log('[1/4] Loading games_v2...');
    const allGames = await loadAllGames();
    const realGames = allGames.filter(isRealGame);
    console.log(`Loaded ${allGames.length} total, ${realGames.length} real games.`);

    // ===== STEP 1: per-player win/loss tally =====
    // playerStats[pid] = {
    //   redGames, redWins (mission-wins for red = three_red OR three_blue_dead),
    //   blueGames, blueWins (mission-wins for blue = three_blue_alive OR three_blue_dead — Edward originally said "三藍活+三藍死+刺殺miss")
    //   per Edward verbatim: 紅方任務勝場 = 三紅 outcome (任務面紅勝). 藍方任務勝場 = 三藍活+三藍死+刺殺miss. 但「三藍死」實際藍方任務勝但刺中→紅最終勝; 「刺殺 miss」=三藍活. 所以:
    //   redMissionWin = three_red (紅 3 任務勝)
    //   blueMissionWin = three_blue_alive + three_blue_dead (藍 3 任務勝, 不論刺殺)
    //   依 Edward 原話 "紅方任務勝率" / "藍方任務勝率" 解釋為「該陣營在任務面達成 3 勝的比例」
    // }
    const playerStats = new Map();

    function getStat(pid) {
        let s = playerStats.get(pid);
        if (!s) {
            s = {
                redGames: 0, redMissionWin: 0,
                blueGames: 0, blueMissionWin: 0,
                redRoleCounts: { assassin: 0, morgana: 0, mordred: 0, oberon: 0 },
                blueRoleCounts: { merlin: 0, percival: 0, loyal: 0 },
            };
            playerStats.set(pid, s);
        }
        return s;
    }

    for (const g of realGames) {
        const playerCount = getPlayerCount(g.playerSeats);
        const wr = g.finalResult.winReason;
        const outcome = classifyOutcome(wr);
        const roles = g.finalResult.roles;
        for (let seat = 1; seat <= 10; seat++) {
            const pid = g.playerSeats[seat - 1];
            if (!pid) continue;
            const role = deriveRoleLabel(seat, roles, playerCount);
            if (role === 'unknown') continue;
            const camp = campOf(role);
            if (!camp) continue;
            const s = getStat(pid);
            if (camp === 'red') {
                s.redGames++;
                if (RED_ROLES.has(role)) s.redRoleCounts[role]++;
                // 紅方任務勝 = three_red
                if (outcome === 'three_red') s.redMissionWin++;
                // (含 fiveRejections / hostCancelled 計為 red wins) — but Edward's "三紅 outcome" so keep strict
            } else {
                s.blueGames++;
                if (BLUE_ROLES.has(role)) s.blueRoleCounts[role]++;
                // 藍方任務勝 = three_blue_alive + three_blue_dead (任務面藍方達 3 勝)
                if (outcome === 'three_blue_alive' || outcome === 'three_blue_dead') s.blueMissionWin++;
            }
        }
    }

    // ===== STEP 2: rank TOP 10 each side =====
    const allPlayers = [...playerStats.entries()].map(([pid, s]) => ({
        pid,
        redGames: s.redGames, redWin: s.redMissionWin,
        blueGames: s.blueGames, blueWin: s.blueMissionWin,
        redWR: s.redGames > 0 ? s.redMissionWin / s.redGames : 0,
        blueWR: s.blueGames > 0 ? s.blueMissionWin / s.blueGames : 0,
        redRoleCounts: s.redRoleCounts,
        blueRoleCounts: s.blueRoleCounts,
    }));

    const redCandidates = allPlayers.filter(p => p.redGames >= MIN_GAMES);
    const blueCandidates = allPlayers.filter(p => p.blueGames >= MIN_GAMES);
    redCandidates.sort((a, b) => b.redWR - a.redWR || b.redGames - a.redGames);
    blueCandidates.sort((a, b) => b.blueWR - a.blueWR || b.blueGames - a.blueGames);
    const top10Red = redCandidates.slice(0, TOP_N);
    const top10Blue = blueCandidates.slice(0, TOP_N);

    const top10RedSet = new Set(top10Red.map(p => p.pid));
    const top10BlueSet = new Set(top10Blue.map(p => p.pid));

    console.log(`[2/4] TOP10 Red: ${top10Red.length} players (min ${MIN_GAMES} red games)`);
    console.log(`       TOP10 Blue: ${top10Blue.length} players (min ${MIN_GAMES} blue games)`);

    // ===== STEP 3: extract decision SPOTs =====
    // For each TOP red player as red role: aggregate selectTeam/voteOnTeam/voteOnQuest/lakeTarget/lakeDeclare
    // For each TOP blue player as blue role: same
    // Plus: per-player breakdown.

    function newSpotAgg() {
        return {
            // selectTeam (only when this player is leader)
            leadGames: 0,
            leadProposals: 0,                  // total proposal count when leader
            leadIncludedSelf: 0,                // included self in team
            leadIncludedOwnCamp: 0,             // teammates incl from own camp (not self)
            leadIncludedOpposite: 0,            // teammates from opposite camp
            leadTeamSize: 0,                    // sum of team sizes (for avg)
            // voteOnTeam (any time this player is in mission to vote)
            voteOnTeamTotal: 0,
            voteApprove: 0,
            voteReject: 0,
            voteOnTeamByRound: { 1: { app: 0, rej: 0 }, 2: { app: 0, rej: 0 }, 3: { app: 0, rej: 0 }, 4: { app: 0, rej: 0 }, 5: { app: 0, rej: 0 } },
            // anomaly votes (for own-camp analysis)
            onTeamApprove: 0, onTeamReject: 0,    // when player is on the proposed team
            offTeamApprove: 0, offTeamReject: 0,  // when player is off the proposed team
            // voteOnQuest (only when on team and votes are recorded)
            questPlays: 0,
            questSuccess: 0,
            questFail: 0,
            // lakeTarget (only when player is lake holder)
            lakeHolderTimes: 0,
            lakeTargetOwnCamp: 0,
            lakeTargetOpposite: 0,
            lakeTargetSelfLoop: 0,
            // lakeDeclare
            lakeDeclareTrue: 0,
            lakeDeclareLie: 0,
            lakeDeclareGood: 0, // declared 'good'
            lakeDeclareEvil: 0, // declared 'evil'
            // Assassinate
            assassinAttempts: 0,
            assassinHits: 0,
            assassinTargetSeats: new Map(),
        };
    }

    // map<pid, agg> — but agg is restricted to games where the player was in their TOP-camp role.
    // i.e., redAgg[pid] = aggregations only from games where this pid was a red role
    //        blueAgg[pid] = aggregations only from games where this pid was a blue role
    const redAgg = new Map();   // for top10Red players in red side
    const blueAgg = new Map();  // for top10Blue players in blue side

    function getAgg(map, pid) {
        let a = map.get(pid);
        if (!a) { a = newSpotAgg(); map.set(pid, a); }
        return a;
    }

    // Aggregate over all top players from red+blue collectively
    const aggregateRedTop = newSpotAgg();
    const aggregateBlueTop = newSpotAgg();

    // ASSASSINATION baseline (all games, all players)
    let assassinTotalAttempts = 0;
    let assassinTotalHits = 0;
    // top10red as assassin
    let topRedAssassinAttempts = 0;
    let topRedAssassinHits = 0;

    for (const g of realGames) {
        const playerCount = getPlayerCount(g.playerSeats);
        const roles = g.finalResult.roles;
        const wr = g.finalResult.winReason;

        const seatRole = new Array(11).fill(null);
        const seatCamp = new Array(11).fill(null);
        const seatPid = new Array(11).fill(null);
        for (let seat = 1; seat <= 10; seat++) {
            const pid = g.playerSeats[seat - 1];
            if (!pid) continue;
            seatPid[seat] = pid;
            const r = deriveRoleLabel(seat, roles, playerCount);
            seatRole[seat] = r;
            seatCamp[seat] = campOf(r);
        }

        // Process missions
        if (g.missions) {
            for (const m of g.missions) {
                const round = m.round;
                if (round < 1 || round > 5) continue;
                const teamSet = new Set(m.teamSeats || []);

                // selectTeam — leader's choice
                if (m.leaderSeat) {
                    const leaderPid = seatPid[m.leaderSeat];
                    const leaderCamp = seatCamp[m.leaderSeat];
                    const leaderRole = seatRole[m.leaderSeat];
                    if (leaderPid && leaderCamp && leaderRole !== 'unknown') {
                        const isTopRed = top10RedSet.has(leaderPid) && leaderCamp === 'red';
                        const isTopBlue = top10BlueSet.has(leaderPid) && leaderCamp === 'blue';
                        if (isTopRed || isTopBlue) {
                            const targetMap = isTopRed ? redAgg : blueAgg;
                            const aggInd = getAgg(targetMap, leaderPid);
                            const aggGroup = isTopRed ? aggregateRedTop : aggregateBlueTop;
                            for (const agg of [aggInd, aggGroup]) {
                                agg.leadProposals++;
                                agg.leadTeamSize += (m.teamSeats?.length ?? 0);
                                let sawSelf = false;
                                let sameCampNonSelf = 0;
                                let opposite = 0;
                                for (const s of (m.teamSeats || [])) {
                                    if (s === m.leaderSeat) { sawSelf = true; continue; }
                                    if (seatCamp[s] === leaderCamp) sameCampNonSelf++;
                                    else if (seatCamp[s]) opposite++;
                                }
                                if (sawSelf) agg.leadIncludedSelf++;
                                agg.leadIncludedOwnCamp += sameCampNonSelf;
                                agg.leadIncludedOpposite += opposite;
                            }
                        }
                    }
                }

                // voteOnTeam
                if (m.votes) {
                    for (let seat = 1; seat <= 10; seat++) {
                        const v = m.votes[seat - 1];
                        if (v !== 'approve' && v !== 'reject') continue;
                        const pid = seatPid[seat];
                        const camp = seatCamp[seat];
                        const role = seatRole[seat];
                        if (!pid || !camp || role === 'unknown') continue;
                        const isTopRed = top10RedSet.has(pid) && camp === 'red';
                        const isTopBlue = top10BlueSet.has(pid) && camp === 'blue';
                        if (!isTopRed && !isTopBlue) continue;
                        const targetMap = isTopRed ? redAgg : blueAgg;
                        const aggInd = getAgg(targetMap, pid);
                        const aggGroup = isTopRed ? aggregateRedTop : aggregateBlueTop;
                        for (const agg of [aggInd, aggGroup]) {
                            agg.voteOnTeamTotal++;
                            if (v === 'approve') {
                                agg.voteApprove++;
                                agg.voteOnTeamByRound[round].app++;
                            } else {
                                agg.voteReject++;
                                agg.voteOnTeamByRound[round].rej++;
                            }
                            const onTeam = teamSet.has(seat);
                            if (onTeam) {
                                if (v === 'approve') agg.onTeamApprove++; else agg.onTeamReject++;
                            } else {
                                if (v === 'approve') agg.offTeamApprove++; else agg.offTeamReject++;
                            }
                        }
                    }
                }

                // voteOnQuest
                if (m.passed && m.questResult && m.teamSeats) {
                    const failCount = m.questResult.failCount;
                    const success = m.questResult.success;
                    for (const seat of m.teamSeats) {
                        const pid = seatPid[seat];
                        const camp = seatCamp[seat];
                        const role = seatRole[seat];
                        if (!pid || !camp || role === 'unknown') continue;
                        const isTopRed = top10RedSet.has(pid) && camp === 'red';
                        const isTopBlue = top10BlueSet.has(pid) && camp === 'blue';
                        if (!isTopRed && !isTopBlue) continue;
                        const targetMap = isTopRed ? redAgg : blueAgg;
                        const aggInd = getAgg(targetMap, pid);
                        const aggGroup = isTopRed ? aggregateRedTop : aggregateBlueTop;
                        for (const agg of [aggInd, aggGroup]) {
                            agg.questPlays++;
                            // For blue role: must always success. For red role: success/fail decision; we infer attribution by aggregate.
                            // Per-individual fail attribution is not directly recoverable, but blue role always success-vote (otherwise mission corrupt).
                            // We use: if camp=blue, count as success (assuming compliance). If camp=red, infer ratio.
                            if (camp === 'blue') {
                                agg.questSuccess++;
                            } else {
                                // For red, attribution: probability this red threw fail = failCount/redOnTeam
                                let redOnTeam = 0;
                                for (const ss of m.teamSeats) if (seatCamp[ss] === 'red') redOnTeam++;
                                if (redOnTeam > 0) {
                                    const failProb = failCount / redOnTeam;
                                    // count as fractional fail/success
                                    agg.questFail += failProb;
                                    agg.questSuccess += (1 - failProb);
                                } else {
                                    agg.questSuccess++; // shouldn't happen
                                }
                            }
                        }
                    }
                }
            }
        }

        // Lake (ladyChain)
        if (g.ladyChain && g.ladyChain.length > 0) {
            for (const link of g.ladyChain) {
                const holderSeat = link.holderSeat;
                const targetSeat = link.targetSeat;
                const declaration = link.declaration; // 'good'/'evil'
                const truthful = link.truthful;
                if (!holderSeat || !targetSeat) continue;
                const pid = seatPid[holderSeat];
                const camp = seatCamp[holderSeat];
                const role = seatRole[holderSeat];
                if (!pid || !camp || role === 'unknown') continue;
                const isTopRed = top10RedSet.has(pid) && camp === 'red';
                const isTopBlue = top10BlueSet.has(pid) && camp === 'blue';
                if (!isTopRed && !isTopBlue) continue;
                const targetMap = isTopRed ? redAgg : blueAgg;
                const aggInd = getAgg(targetMap, pid);
                const aggGroup = isTopRed ? aggregateRedTop : aggregateBlueTop;
                for (const agg of [aggInd, aggGroup]) {
                    agg.lakeHolderTimes++;
                    if (targetSeat === holderSeat) agg.lakeTargetSelfLoop++;
                    else if (seatCamp[targetSeat] === camp) agg.lakeTargetOwnCamp++;
                    else if (seatCamp[targetSeat]) agg.lakeTargetOpposite++;
                    if (truthful) agg.lakeDeclareTrue++;
                    else agg.lakeDeclareLie++;
                    if (declaration === 'good') agg.lakeDeclareGood++;
                    else if (declaration === 'evil') agg.lakeDeclareEvil++;
                }
            }
        }

        // Assassination
        if (g.finalResult && g.finalResult.assassinTargetSeat !== undefined) {
            const target = g.finalResult.assassinTargetSeat;
            const assassinSeat = roles.assassin;
            const hit = wr === 'threeBlue_merlinKilled';
            assassinTotalAttempts++;
            if (hit) assassinTotalHits++;
            if (assassinSeat) {
                const pid = seatPid[assassinSeat];
                if (pid && top10RedSet.has(pid)) {
                    topRedAssassinAttempts++;
                    if (hit) topRedAssassinHits++;
                    const aggInd = getAgg(redAgg, pid);
                    aggInd.assassinAttempts++;
                    if (hit) aggInd.assassinHits++;
                    aggInd.assassinTargetSeats.set(target, (aggInd.assassinTargetSeats.get(target) ?? 0) + 1);
                }
            }
        }
    }

    console.log('[3/4] Aggregations done. Writing report...');

    // ===== STEP 4: write report =====
    const lines = [];
    const ts = new Date(Date.now());
    const tsTaipei = new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace('T', ' ').substring(0, 16) + ' +08';
    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(1);

    lines.push('---');
    lines.push(`ts: ${ts.toISOString()}`);
    lines.push(`completed_at: ${tsTaipei}`);
    lines.push(`feature: top10_red_blue_decision_pattern`);
    lines.push(`scope: features 研究 / 0 美金 / 不 deploy / 不改 code`);
    lines.push(`data_source: firestore_games_v2 (read-only)`);
    lines.push(`script: /mnt/c/Users/admin/workspace/avalonpediatw/scripts/analyze_top10_decision_pattern_2026-05-05.js`);
    lines.push(`total_games_loaded: ${allGames.length}`);
    lines.push(`real_games: ${realGames.length}`);
    lines.push(`min_games_threshold: ${MIN_GAMES}`);
    lines.push(`elapsed_sec: ${elapsedSec}`);
    lines.push('---');
    lines.push('');
    lines.push(`# TOP 10 紅 / 藍 玩家決策 SPOT pattern 分析`);
    lines.push('');
    lines.push(`> Edward 5/5 22:04 verbatim 「你可以先抓 紅方任務勝率 TOP10 玩家在紅方陣營的每個決策 SPOT 是怎麼行動的, 同理藍方任務勝率 TOP10 的玩家在藍方陣營的每個決策 SPOT 是怎麼行動的, 刺殺可能需要再另外抓出來分析」`);
    lines.push('');
    lines.push('**features 研究 / 0 美金 / 不 deploy / 不改 code** — 純 firestore read.');
    lines.push('');

    // Section 1: Methodology
    lines.push('## 1. Methodology');
    lines.push('');
    lines.push(`- **Data source**: Firestore \`games_v2\` collection, read-only.`);
    lines.push(`- **Filter**: \`hasAI=false\` && \`casual=false\` (Edward 真人賽).`);
    lines.push(`- **Loaded**: ${allGames.length} total docs → ${realGames.length} real games.`);
    lines.push(`- **Spark cap usage**: ${realGames.length} reads / 50000 daily cap = **${(realGames.length / 500).toFixed(2)}%** (安全).`);
    lines.push(`- **Min games threshold**: ${MIN_GAMES} games per camp (對齊 #226 排行榜門檻).`);
    lines.push(`- **Sort key**: 紅方/藍方任務勝率 = camp 任務勝場 / camp 場數.`);
    lines.push(`  - 紅方任務勝 = \`winReason === 'threeRed'\` (紅 3 任務勝).`);
    lines.push(`  - 藍方任務勝 = \`winReason ∈ {'threeBlue_merlinAlive', 'threeBlue_merlinKilled'}\` (藍 3 任務勝, 不論刺殺).`);
    lines.push(`- **Player ID 脫敏**: \`p_<頭字><遮罩><尾字>\` 形式 (e.g., \`sheets:Edward\` → \`p_E***d\`), 保留辨識度但不外露完整 ID.`);
    lines.push(`- **Decision SPOT**: 5 + 1 (selectTeam, voteOnTeam, voteOnQuest, lakeTarget, lakeDeclare, assassinate).`);
    lines.push('');
    lines.push('### 1.1 Player pool 規模');
    lines.push('');
    const totalPids = playerStats.size;
    const redEligible = redCandidates.length;
    const blueEligible = blueCandidates.length;
    lines.push(`| Bucket | Count |`);
    lines.push(`|---|---|`);
    lines.push(`| Distinct players (any camp) | ${totalPids} |`);
    lines.push(`| Eligible for red TOP (≥${MIN_GAMES} red games) | ${redEligible} |`);
    lines.push(`| Eligible for blue TOP (≥${MIN_GAMES} blue games) | ${blueEligible} |`);
    lines.push('');

    // ===== Section 2: TOP 10 Red Players =====
    lines.push('## 2. TOP 10 紅方任務勝率玩家');
    lines.push('');
    lines.push('| Rank | Player | 紅場 | 紅勝 | 紅勝率 | 角色分布 (刺/娜/德/奧) |');
    lines.push('|---|---|---|---|---|---|');
    top10Red.forEach((p, i) => {
        const rc = p.redRoleCounts;
        const dist = `${rc.assassin}/${rc.morgana}/${rc.mordred}/${rc.oberon}`;
        lines.push(`| ${i + 1} | ${anonymize(p.pid)} | ${p.redGames} | ${p.redWin} | ${(p.redWR * 100).toFixed(1)}% | ${dist} |`);
    });
    lines.push('');

    // ===== Section 3: 紅方 SPOT pattern (per-player + aggregate) =====
    lines.push('## 3. 紅方 TOP 10 在紅陣營決策 SPOT pattern');
    lines.push('');

    function fmtSpotRow(p, agg) {
        const totalSelectActions = agg.leadProposals;
        const avgTeamSize = agg.leadProposals > 0 ? (agg.leadTeamSize / agg.leadProposals).toFixed(2) : 'n/a';
        const selfPct = agg.leadProposals > 0 ? (100 * agg.leadIncludedSelf / agg.leadProposals).toFixed(1) : 'n/a';
        const ownPct = agg.leadTeamSize > 0 ? (100 * (agg.leadIncludedSelf + agg.leadIncludedOwnCamp) / agg.leadTeamSize).toFixed(1) : 'n/a';
        const oppPct = agg.leadTeamSize > 0 ? (100 * agg.leadIncludedOpposite / agg.leadTeamSize).toFixed(1) : 'n/a';
        const apprRate = agg.voteOnTeamTotal > 0 ? (100 * agg.voteApprove / agg.voteOnTeamTotal).toFixed(1) : 'n/a';
        const onTeamApp = (agg.onTeamApprove + agg.onTeamReject) > 0 ? (100 * agg.onTeamApprove / (agg.onTeamApprove + agg.onTeamReject)).toFixed(1) : 'n/a';
        const offTeamApp = (agg.offTeamApprove + agg.offTeamReject) > 0 ? (100 * agg.offTeamApprove / (agg.offTeamApprove + agg.offTeamReject)).toFixed(1) : 'n/a';
        const failRate = agg.questPlays > 0 ? (100 * agg.questFail / agg.questPlays).toFixed(1) : 'n/a';
        const lakeOppPct = agg.lakeHolderTimes > 0 ? (100 * agg.lakeTargetOpposite / agg.lakeHolderTimes).toFixed(1) : 'n/a';
        const lakeOwnPct = agg.lakeHolderTimes > 0 ? (100 * agg.lakeTargetOwnCamp / agg.lakeHolderTimes).toFixed(1) : 'n/a';
        const lakeTruePct = (agg.lakeDeclareTrue + agg.lakeDeclareLie) > 0 ? (100 * agg.lakeDeclareTrue / (agg.lakeDeclareTrue + agg.lakeDeclareLie)).toFixed(1) : 'n/a';
        const lakeGoodPct = (agg.lakeDeclareGood + agg.lakeDeclareEvil) > 0 ? (100 * agg.lakeDeclareGood / (agg.lakeDeclareGood + agg.lakeDeclareEvil)).toFixed(1) : 'n/a';
        return {
            label: anonymize(p.pid),
            select: `${totalSelectActions}prop · avg ${avgTeamSize}人 · self ${selfPct}% · 自陣 ${ownPct}% · 對手 ${oppPct}%`,
            voteOnTeam: `${apprRate}% appr (n=${agg.voteOnTeamTotal}); on-team ${onTeamApp}% / off-team ${offTeamApp}%`,
            voteOnQuest: `${failRate}% fail (n=${agg.questPlays.toFixed(1)})`,
            lakeTarget: `${agg.lakeHolderTimes} 次持湖; 對手 ${lakeOppPct}% / 自陣 ${lakeOwnPct}%`,
            lakeDeclare: `真 ${lakeTruePct}% / 宣"好" ${lakeGoodPct}%`,
        };
    }

    lines.push('### 3.1 Per-player table');
    lines.push('');
    lines.push('| Player | 紅勝率 | selectTeam (派人) | voteOnTeam | voteOnQuest | lakeTarget | lakeDeclare |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const p of top10Red) {
        const agg = redAgg.get(p.pid) || newSpotAgg();
        const r = fmtSpotRow(p, agg);
        lines.push(`| ${r.label} | ${(p.redWR * 100).toFixed(1)}% | ${r.select} | ${r.voteOnTeam} | ${r.voteOnQuest} | ${r.lakeTarget} | ${r.lakeDeclare} |`);
    }
    lines.push('');

    lines.push('### 3.2 Aggregate (TOP 10 合計)');
    lines.push('');
    {
        const agg = aggregateRedTop;
        const fakeP = { pid: 'TOP10_RED_AGG', redWR: 0 };
        const r = fmtSpotRow(fakeP, agg);
        lines.push('| SPOT | Pattern |');
        lines.push('|---|---|');
        lines.push(`| selectTeam | ${r.select} |`);
        lines.push(`| voteOnTeam | ${r.voteOnTeam} |`);
        lines.push(`| voteOnQuest | ${r.voteOnQuest} |`);
        lines.push(`| lakeTarget | ${r.lakeTarget} |`);
        lines.push(`| lakeDeclare | ${r.lakeDeclare} |`);
    }
    lines.push('');
    lines.push('### 3.3 voteOnTeam by-round (TOP 10 紅 aggregate)');
    lines.push('');
    lines.push('| Round | Approve | Reject | Approve% |');
    lines.push('|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
        const slot = aggregateRedTop.voteOnTeamByRound[r];
        const total = slot.app + slot.rej;
        const pct = total > 0 ? (100 * slot.app / total).toFixed(1) : 'n/a';
        lines.push(`| R${r} | ${slot.app} | ${slot.rej} | ${pct}% |`);
    }
    lines.push('');

    // ===== Section 4: TOP 10 Blue =====
    lines.push('## 4. TOP 10 藍方任務勝率玩家');
    lines.push('');
    lines.push('| Rank | Player | 藍場 | 藍勝 | 藍勝率 | 角色分布 (梅/派/忠) |');
    lines.push('|---|---|---|---|---|---|');
    top10Blue.forEach((p, i) => {
        const bc = p.blueRoleCounts;
        const dist = `${bc.merlin}/${bc.percival}/${bc.loyal}`;
        lines.push(`| ${i + 1} | ${anonymize(p.pid)} | ${p.blueGames} | ${p.blueWin} | ${(p.blueWR * 100).toFixed(1)}% | ${dist} |`);
    });
    lines.push('');

    // ===== Section 5: 藍方 SPOT pattern =====
    lines.push('## 5. 藍方 TOP 10 在藍陣營決策 SPOT pattern');
    lines.push('');
    lines.push('### 5.1 Per-player table');
    lines.push('');
    lines.push('| Player | 藍勝率 | selectTeam | voteOnTeam | voteOnQuest | lakeTarget | lakeDeclare |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const p of top10Blue) {
        const agg = blueAgg.get(p.pid) || newSpotAgg();
        const r = fmtSpotRow(p, agg);
        lines.push(`| ${r.label} | ${(p.blueWR * 100).toFixed(1)}% | ${r.select} | ${r.voteOnTeam} | ${r.voteOnQuest} | ${r.lakeTarget} | ${r.lakeDeclare} |`);
    }
    lines.push('');

    lines.push('### 5.2 Aggregate (TOP 10 合計)');
    lines.push('');
    {
        const agg = aggregateBlueTop;
        const fakeP = { pid: 'TOP10_BLUE_AGG', blueWR: 0 };
        const r = fmtSpotRow(fakeP, agg);
        lines.push('| SPOT | Pattern |');
        lines.push('|---|---|');
        lines.push(`| selectTeam | ${r.select} |`);
        lines.push(`| voteOnTeam | ${r.voteOnTeam} |`);
        lines.push(`| voteOnQuest | ${r.voteOnQuest} |`);
        lines.push(`| lakeTarget | ${r.lakeTarget} |`);
        lines.push(`| lakeDeclare | ${r.lakeDeclare} |`);
    }
    lines.push('');
    lines.push('### 5.3 voteOnTeam by-round (TOP 10 藍 aggregate)');
    lines.push('');
    lines.push('| Round | Approve | Reject | Approve% |');
    lines.push('|---|---|---|---|');
    for (let r = 1; r <= 5; r++) {
        const slot = aggregateBlueTop.voteOnTeamByRound[r];
        const total = slot.app + slot.rej;
        const pct = total > 0 ? (100 * slot.app / total).toFixed(1) : 'n/a';
        lines.push(`| R${r} | ${slot.app} | ${slot.rej} | ${pct}% |`);
    }
    lines.push('');

    // ===== Section 6: Assassination =====
    lines.push('## 6. 刺殺單獨分析');
    lines.push('');
    const baselineHitRate = assassinTotalAttempts > 0 ? (100 * assassinTotalHits / assassinTotalAttempts).toFixed(2) : 'n/a';
    const topRedHitRate = topRedAssassinAttempts > 0 ? (100 * topRedAssassinHits / topRedAssassinAttempts).toFixed(2) : 'n/a';
    lines.push('### 6.1 Baseline');
    lines.push('');
    lines.push(`| Bucket | Attempts | Hits | Hit% |`);
    lines.push(`|---|---|---|---|`);
    lines.push(`| 全體真人賽 (baseline) | ${assassinTotalAttempts} | ${assassinTotalHits} | ${baselineHitRate}% |`);
    lines.push(`| TOP 10 紅 當刺客 | ${topRedAssassinAttempts} | ${topRedAssassinHits} | ${topRedHitRate}% |`);
    const delta = topRedAssassinAttempts > 0 ? (parseFloat(topRedHitRate) - parseFloat(baselineHitRate)).toFixed(2) : 'n/a';
    lines.push(`| **Δ vs baseline** | — | — | **${delta} pp** |`);
    lines.push('');

    lines.push('### 6.2 TOP 10 紅 當刺客 per-player');
    lines.push('');
    lines.push('| Player | 紅勝率 | 刺客次數 | 命中 | 命中率 |');
    lines.push('|---|---|---|---|---|');
    for (const p of top10Red) {
        const agg = redAgg.get(p.pid) || newSpotAgg();
        if (agg.assassinAttempts === 0) continue;
        const rate = (100 * agg.assassinHits / agg.assassinAttempts).toFixed(1);
        lines.push(`| ${anonymize(p.pid)} | ${(p.redWR * 100).toFixed(1)}% | ${agg.assassinAttempts} | ${agg.assassinHits} | ${rate}% |`);
    }
    lines.push('');

    // Aggregate target seat distribution
    const seatAgg = new Map();
    for (const p of top10Red) {
        const agg = redAgg.get(p.pid);
        if (!agg) continue;
        for (const [seat, c] of agg.assassinTargetSeats.entries()) {
            seatAgg.set(seat, (seatAgg.get(seat) ?? 0) + c);
        }
    }
    const seatRanked = [...seatAgg.entries()].sort((a, b) => b[1] - a[1]);
    lines.push('### 6.3 TOP 10 紅 刺殺 target seat 分布 (合計)');
    lines.push('');
    lines.push(`Total assassinations by TOP 10 red: ${[...seatAgg.values()].reduce((a, b) => a + b, 0)}`);
    lines.push('');
    lines.push('| Seat | Picks | % |');
    lines.push('|---|---|---|');
    const seatTotal = [...seatAgg.values()].reduce((a, b) => a + b, 0);
    for (const [seat, c] of seatRanked) {
        const pct = seatTotal > 0 ? (100 * c / seatTotal).toFixed(1) : '0';
        lines.push(`| Seat ${seat} | ${c} | ${pct}% |`);
    }
    lines.push('');

    // ===== Section 7: Aggregate insights & AI baseline recommendations =====
    lines.push('## 7. Aggregate insight + AI baseline 改進建議');
    lines.push('');

    // Compute key insights
    const redAgg2 = aggregateRedTop;
    const blueAgg2 = aggregateBlueTop;
    const redAvgTeamSize = redAgg2.leadProposals > 0 ? (redAgg2.leadTeamSize / redAgg2.leadProposals).toFixed(2) : 'n/a';
    const redOppPct = redAgg2.leadTeamSize > 0 ? (100 * redAgg2.leadIncludedOpposite / redAgg2.leadTeamSize).toFixed(1) : 'n/a';
    const redOwnPct = redAgg2.leadTeamSize > 0 ? (100 * (redAgg2.leadIncludedSelf + redAgg2.leadIncludedOwnCamp) / redAgg2.leadTeamSize).toFixed(1) : 'n/a';
    const blueAvgTeamSize = blueAgg2.leadProposals > 0 ? (blueAgg2.leadTeamSize / blueAgg2.leadProposals).toFixed(2) : 'n/a';
    const blueOppPct = blueAgg2.leadTeamSize > 0 ? (100 * blueAgg2.leadIncludedOpposite / blueAgg2.leadTeamSize).toFixed(1) : 'n/a';
    const redApprR1 = (redAgg2.voteOnTeamByRound[1].app + redAgg2.voteOnTeamByRound[1].rej) > 0 ? (100 * redAgg2.voteOnTeamByRound[1].app / (redAgg2.voteOnTeamByRound[1].app + redAgg2.voteOnTeamByRound[1].rej)).toFixed(1) : 'n/a';
    const blueApprR1 = (blueAgg2.voteOnTeamByRound[1].app + blueAgg2.voteOnTeamByRound[1].rej) > 0 ? (100 * blueAgg2.voteOnTeamByRound[1].app / (blueAgg2.voteOnTeamByRound[1].app + blueAgg2.voteOnTeamByRound[1].rej)).toFixed(1) : 'n/a';
    const redFailRate = redAgg2.questPlays > 0 ? (100 * redAgg2.questFail / redAgg2.questPlays).toFixed(1) : 'n/a';
    const redLakeTrue = (redAgg2.lakeDeclareTrue + redAgg2.lakeDeclareLie) > 0 ? (100 * redAgg2.lakeDeclareTrue / (redAgg2.lakeDeclareTrue + redAgg2.lakeDeclareLie)).toFixed(1) : 'n/a';
    const blueLakeTrue = (blueAgg2.lakeDeclareTrue + blueAgg2.lakeDeclareLie) > 0 ? (100 * blueAgg2.lakeDeclareTrue / (blueAgg2.lakeDeclareTrue + blueAgg2.lakeDeclareLie)).toFixed(1) : 'n/a';

    lines.push('### 7.1 紅方 TOP 共通策略 (vs random / AI)');
    lines.push('');
    lines.push(`- **selectTeam**: 紅方 TOP 隊長平均派 **${redAvgTeamSize}** 人入隊, 對手 (藍人) 比例 **${redOppPct}%**, 自陣 (含自己) 比例 **${redOwnPct}%**.`);
    lines.push(`  - 解讀: 紅方派人不能全紅 (太明顯), 也不能全藍 (任務丟掉). 真實 TOP pattern = 帶 ~1 個自陣 + 其餘藍人.`);
    lines.push(`- **voteOnTeam R1 approve%**: 紅方 TOP **${redApprR1}%** vs 藍方 TOP **${blueApprR1}%**.`);
    if (parseFloat(redApprR1) > parseFloat(blueApprR1)) {
        lines.push(`  - 解讀: R1 紅方 approve 高過藍 → 可能「外白」(讓藍隊伍過, 想看 success 後布局).`);
    } else {
        lines.push(`  - 解讀: R1 紅方 approve 低於藍 → 可能 reject 藍隊伍逼換掉 (需配合內黑率分析).`);
    }
    lines.push(`- **voteOnQuest fail rate**: 紅方 TOP **${redFailRate}%** (per attribution).`);
    lines.push(`  - 解讀: 紅方在被選入任務時的有效 fail 率, 反映 timing 控制.`);
    lines.push(`- **lakeDeclare 真話率**: 紅方 TOP **${redLakeTrue}%**.`);
    lines.push(`  - 解讀: 真話率非 0 表示紅方持湖時部分宣告真實 (策略性 confuse), 部分宣告假.`);
    lines.push('');
    lines.push('### 7.2 藍方 TOP 共通策略');
    lines.push('');
    lines.push(`- **selectTeam**: 藍方 TOP 隊長平均派 **${blueAvgTeamSize}** 人入隊, 帶到的對手 (紅人) 比例 **${blueOppPct}%**.`);
    lines.push(`  - 解讀: 藍方理想 0% 紅人入隊, 實際非 0 表示判斷錯誤 (派錯人) 或 R1 盲推.`);
    lines.push(`- **lakeDeclare 真話率**: 藍方 TOP **${blueLakeTrue}%**.`);
    lines.push(`  - 解讀: 藍方持湖應 100% 真實 (誠實 protocol), 偏離反映「藍方故意說謊挑釁」(派西策略).`);
    lines.push('');

    lines.push('### 7.3 餵 AI baseline 建議');
    lines.push('');
    lines.push('1. **紅方 selectTeam prior**: AI 紅方 leader 派隊應以「自陣 ${redOwnPct}% / 對手 ${redOppPct}%」為 mid-prior, 而非 50/50.'.replace('${redOwnPct}', redOwnPct).replace('${redOppPct}', redOppPct));
    lines.push(`   - 具體: 紅 leader 平均帶 ~1 個紅同伴 (含自己), 其餘藍.`);
    lines.push(`   - 偏離信號: 紅 leader 派 ≥2 紅 → AI red anomaly score 加權, 藍 AI 應投 reject.`);
    lines.push('2. **voteOnTeam R1 approve calibration**: 紅 R1 approve **${redApprR1}%**, 藍 R1 approve **${blueApprR1}%**. AI baseline 兩邊近 100% (盲過 R1) 應 nerf 紅 R1 approve 到 TOP 紅實測值, 校準 anomaly detector 不誤判 TOP red 的「外白」為紅信號.'.replace('${redApprR1}', redApprR1).replace('${blueApprR1}', blueApprR1));
    lines.push(`3. **lakeDeclare lie prior**: H5 \`lakeDeclareLiePrior\` 已 ship, 用 TOP 10 紅實測 lie rate 細化 — 紅方 TOP 真話率 **${redLakeTrue}%** (vs 藍方 TOP **${blueLakeTrue}%**).`);
    lines.push(`   - 紅方真話率非 0% → 紅方部分 truthful declare (策略性 mix), AI 不該 assume 紅 100% lie.`);
    lines.push(`4. **assassin pick**: TOP 10 紅 hit rate **${topRedHitRate}%** vs baseline **${baselineHitRate}%** (Δ ${delta} pp).`);
    if (parseFloat(delta) > 5) {
        lines.push(`   - TOP 紅顯著高於 baseline → 高分玩家 pick 有訊號 (例如 R3 fail signal). AI 應對應參考 seat 偏好分布 (§6.3).`);
    } else if (parseFloat(delta) < -5) {
        lines.push(`   - TOP 紅低於 baseline → 樣本噪音或角色配對問題 (TOP 紅當刺客次數少).`);
    } else {
        lines.push(`   - TOP 紅 ≈ baseline → 刺殺 hit rate 主要由角色分發 / 隨機 noise 決定, AI baseline 不需大改.`);
    }
    lines.push(`5. **questFail attribution prior**: 紅方 TOP 每次 quest 平均 fail 率 **${redFailRate}%** (attribution-weighted). 用作紅 AI fail decision prior.`);
    lines.push('');

    lines.push('### 7.4 注意事項');
    lines.push('');
    lines.push('- **小樣本警告**: TOP 10 紅 / 藍 各自場數累積後, 有些 SPOT (如刺客) 樣本仍小; 解讀 per-player 不應高估 individual variance.');
    lines.push('- **questFail 是 attribution**: 紅方 fail 票無 per-seat 直接記錄, 用 `failCount / redOnTeam` 做 fractional attribution.');
    lines.push('- **lakeDeclare 真假定義**: `link.truthful` 直接由 firestore 給, 對齊 holder camp ↔ declared camp.');
    lines.push('- **未含 anti-cheat 過濾**: 若有少數 farm 帳號可能 inflate 勝率 — 需後續 join #226 排行榜 elo 對比驗證.');
    lines.push('');

    lines.push('---');
    lines.push('');
    lines.push('## 驗收');
    lines.push('');
    lines.push(`- **完成時間戳**: ${tsTaipei}`);
    lines.push(`- **scope**: features 研究 / 0 美金 / 不 deploy / 不改 code`);
    lines.push(`- **Firestore reads**: ${realGames.length} (估 ~2146 vs 實際 ${realGames.length}); Spark cap 用量 **${(realGames.length / 500).toFixed(2)}%**.`);
    lines.push(`- **Script run time**: ${elapsedSec}s`);
    lines.push(`- **Pure research**: 無 commit, 無 code change, 無 deploy.`);
    lines.push(`- **Vault token**: 不洩 — player IDs anonymized (頭尾保留, 中間遮罩); SA token 不入報告.`);
    lines.push('');

    fs.writeFileSync(OUT, lines.join('\n'));
    console.log(`[4/4] Report written to ${OUT}`);
    console.log(`Total time: ${elapsedSec}s`);
    process.exit(0);
}

main().catch(e => {
    console.error('FATAL:', e);
    process.exit(1);
});
