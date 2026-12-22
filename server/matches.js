const { randomInt } = require('crypto');
const { transaction } = require('./db');
const { levelInfo } = require('./accounts');
const { countsForLuck } = require('../src/shared/rules');

const HISTORY_LIMIT = 30;
const BOARD_SIZE = 10;
const EVENT_BOARD_SIZE = 25;
const RAFFLE_DAILY_CAP = 5;
// Wipeout-rate boards need a few games under your belt to mean anything
const BOARD_MIN_GAMES = 5;

const centralDay = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

class Matches {
  constructor(db, accounts) {
    this.db = db;
    this.accounts = accounts;
    this.q = {
      insertMatch: db.prepare(
        'INSERT INTO matches (code, mode, players, bots, turns, seats, winners, started_at, ended_at, guild_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ),
      insertPlayer: db.prepare('INSERT OR IGNORE INTO match_players (match_id, user_id, seat, won, roll_count, six_count, active) VALUES (?, ?, ?, ?, ?, ?, ?)'),
      eventMatches: db.prepare(
        `SELECT m.id, m.players, m.seats, m.ended_at, mp.user_id, mp.seat, mp.won, mp.active
         FROM matches m JOIN match_players mp ON mp.match_id = m.id
         WHERE m.guild_id = ? AND m.players >= 2 AND (? IS NULL OR m.ended_at >= ?) AND (? IS NULL OR m.ended_at <= ?)
         ORDER BY m.ended_at ASC`
      ),
      history: db.prepare(
        `SELECT m.*, mp.seat AS my_seat, mp.won AS my_won FROM match_players mp JOIN matches m ON m.id = mp.match_id
         WHERE mp.user_id = ? ORDER BY m.ended_at DESC LIMIT ?`
      ),
      leadersWins: db.prepare("SELECT * FROM users WHERE games >= ? ORDER BY wins DESC, games DESC LIMIT ?"),
      leadersSixes: db.prepare("SELECT * FROM users WHERE sixes > 0 ORDER BY sixes DESC, games DESC LIMIT ?"),
      leadersCaptures: db.prepare("SELECT * FROM users WHERE captures > 0 ORDER BY captures DESC, games DESC LIMIT ?"),
      leadersRate: db.prepare("SELECT * FROM users WHERE games >= ? ORDER BY (wins * 1.0 / games) DESC, wins DESC LIMIT ?"),
      leadersLevel: db.prepare("SELECT * FROM users ORDER BY xp DESC LIMIT ?"),
      leadersLucky: db.prepare("SELECT u.*, COUNT(*) AS lucky_months, MAX(lm.month) AS lucky_last FROM luckiest_months lm JOIN users u ON u.id = lm.player_id GROUP BY u.id ORDER BY lucky_months DESC, MIN(lm.month) ASC LIMIT ?"),
      leadersUnlucky: db.prepare("SELECT u.*, COUNT(*) AS unlucky_months, MAX(um.month) AS unlucky_last FROM unluckiest_months um JOIN users u ON u.id = um.player_id GROUP BY u.id ORDER BY unlucky_months DESC, MIN(um.month) ASC LIMIT ?"),
      leadersHome: db.prepare("SELECT * FROM users WHERE marbles_home > 0 ORDER BY marbles_home DESC, games DESC LIMIT ?"),
    };
  }

  // Snapshot a finished game: one match row + one match_players row per human who sat at the table
  record(room, now = Date.now()) {
    const game = room.game;
    const seats = room.seats.map((p, seat) => room.placedPlayers?.[seat] || p);
    const humans = seats.filter((p) => p && !p.isBot && p.userId);
    if (!game || game.phase !== 'over' || !humans.length || !Array.isArray(game.winners) || !game.winners.length || !game.winners.every((seat) => game.active.includes(seat))) return;
    const winners = game.winners || [];
    const seatRows = game.active.map((seat) => {
      const p = seats[seat];
      const stats = game.stats?.[seat] || {};
      const home = game.marbles[seat]?.filter((m) => m.zone === 'home').length || 0;
      return {
        seat,
        name: p?.name || null,
        userId: p && !p.isBot ? p.userId : null,
        bot: !p || p.isBot,
        won: winners.includes(seat),
        home,
        captures: stats.captures || 0,
        sixes: stats.sixes || 0,
      };
    });
    const snapshot = game.houseRules ? { seats: seatRows, houseRules: game.houseRules, placements: game.placements } : seatRows;
    const countsForRace = countsForLuck(game.houseRules);
    const turns = (game.stats || []).reduce((sum, s) => sum + (s?.rolls || 0), 0);
    transaction(this.db, () => {
      const info = this.q.insertMatch.run(
        room.code,
        game.mode || 'solo',
        humans.length,
        game.active.length - humans.length,
        turns,
        JSON.stringify(snapshot),
        JSON.stringify(winners),
        game.pick?.t || now,
        now,
        room.guildId || null
      );
      const matchId = info.lastInsertRowid;
      for (const row of seatRows) {
        if (!row.userId) continue;
        const player = seats[row.seat];
        const stats = game.stats?.[row.seat];
        const played = game.played?.[row.seat];
        const away = !!player?.away || !!player?.idle || player?.connected === false;
        const eligible = countsForRace && !away;
        const rolls = !eligible || stats?.rolls == null ? null : Math.max(0, stats.rolls - (played?.coveredRolls || 0));
        const sixes = !eligible || stats?.sixes == null ? null : Math.max(0, stats.sixes - (played?.coveredSixes || 0));
        this.q.insertPlayer.run(matchId, row.userId, row.seat, row.won ? 1 : 0, rolls, sixes, away ? 0 : 1);
      }
    });
  }

  // A player's recent games, shaped for the profile's match-history list
  history(userId, limit = HISTORY_LIMIT) {
    return this.q.history.all(userId, limit).map((m) => ({
      id: m.id,
      mode: m.mode,
      players: m.players,
      bots: m.bots,
      turns: m.turns,
      endedAt: m.ended_at,
      mySeat: m.my_seat,
      won: !!m.my_won,
      ...readSnapshot(m.seats),
    }));
  }

  // The leaderboard tabs: each returns up to BOARD_SIZE public mini-cards
  leaders() {
    const mini = (u) => ({
      id: u.id,
      name: u.name,
      level: levelInfo(u.xp).level,
      tags: this.accounts.tags(u),
      badges: this.accounts.badges(u),
      wins: u.wins,
      games: u.games,
      captures: u.captures,
      sixes: u.sixes || 0,
      home: u.marbles_home || 0,
      xp: u.xp,
      ...(u.lucky_months ? { luckyMonths: u.lucky_months, luckyLast: u.lucky_last } : {}),
      ...(u.unlucky_months ? { unluckyMonths: u.unlucky_months, unluckyLast: u.unlucky_last } : {}),
    });
    const lead = this.accounts.monthLeader();
    const leadUser = lead && this.accounts.getUser(lead.id);
    const unluckyLead = this.accounts.unluckyMonthLeader();
    const unluckyLeadUser = unluckyLead && this.accounts.getUser(unluckyLead.id);
    return {
      luckyNow: leadUser ? { ...mini(leadUser), rate: lead.rate, rolls: lead.rolls, sixes: lead.sixes, monthName: lead.monthName, endsAt: lead.endsAt } : null,
      unluckyNow: unluckyLeadUser ? { ...mini(unluckyLeadUser), rate: unluckyLead.rate, rolls: unluckyLead.rolls, sixes: unluckyLead.sixes, monthName: unluckyLead.monthName, endsAt: unluckyLead.endsAt } : null,
      wins: this.q.leadersWins.all(BOARD_MIN_GAMES, BOARD_SIZE).map(mini),
      winRate: this.q.leadersRate.all(BOARD_MIN_GAMES, BOARD_SIZE).map(mini),
      sixes: this.q.leadersSixes.all(BOARD_SIZE).map(mini),
      captures: this.q.leadersCaptures.all(BOARD_SIZE).map(mini),
      home: this.q.leadersHome.all(BOARD_SIZE).map(mini),
      level: this.q.leadersLevel.all(BOARD_SIZE).map(mini),
      lucky: this.q.leadersLucky.all(BOARD_SIZE).map(mini),
      unlucky: this.q.leadersUnlucky.all(BOARD_SIZE).map(mini),
    };
  }

  eventBoard({ guildId, startAt = null, endAt = null, limit = EVENT_BOARD_SIZE } = {}) {
    if (!guildId) return { rows: [], totalMatches: 0, totalTickets: 0, entrants: 0 };
    const rows = this.q.eventMatches.all(guildId, startAt, startAt, endAt, endAt);
    const matchIds = new Set();
    const byUser = new Map();
    for (const r of rows) {
      if (r.active === 0) continue;
      matchIds.add(r.id);
      const snap = readSnapshot(r.seats);
      const seatRow = (snap.seats || []).find((s) => s.seat === r.seat) || {};
      const humans = Math.max(2, Math.min(4, Number(r.players) || 2));
      const won = !!r.won;
      const captures = Number(seatRow.captures) || 0;
      const home = Math.min(5, Number(seatRow.home) || 0);
      const pts = humans * 10 + (won ? humans * 15 : 0) + captures * 3 + home * 2;
      let entry = byUser.get(r.user_id);
      if (!entry) {
        entry = { userId: r.user_id, points: 0, games: 0, wins: 0, captures: 0, home: 0, days: new Map() };
        byUser.set(r.user_id, entry);
      }
      entry.points += pts;
      entry.games += 1;
      if (won) entry.wins += 1;
      entry.captures += captures;
      entry.home += home;
      const day = centralDay(r.ended_at);
      entry.days.set(day, Math.min(RAFFLE_DAILY_CAP, (entry.days.get(day) || 0) + 1));
    }
    const all = [];
    let totalTickets = 0;
    for (const entry of byUser.values()) {
      const user = this.accounts.getUser(entry.userId);
      if (!user || user.banned_at) continue;
      const tickets = [...entry.days.values()].reduce((sum, n) => sum + n, 0);
      totalTickets += tickets;
      all.push({
        id: user.id,
        discordId: user.discord_id || null,
        name: user.name,
        level: levelInfo(user.xp).level,
        tags: this.accounts.tags(user),
        badges: this.accounts.badges(user),
        points: entry.points,
        games: entry.games,
        wins: entry.wins,
        captures: entry.captures,
        home: entry.home,
        tickets,
      });
    }
    all.sort((a, b) => b.points - a.points || b.wins - a.wins || b.games - a.games || a.name.localeCompare(b.name));
    return {
      rows: limit ? all.slice(0, limit) : all,
      totalMatches: matchIds.size,
      totalTickets,
      entrants: all.length,
    };
  }

  drawEventRaffle({ guildId, startAt = null, endAt = null, excludeIds = [] } = {}) {
    const exclude = new Set(excludeIds);
    const board = this.eventBoard({ guildId, startAt, endAt, limit: 0 });
    const pool = board.rows.filter((r) => r.tickets > 0 && !exclude.has(r.id));
    const totalTickets = pool.reduce((sum, r) => sum + r.tickets, 0);
    if (!totalTickets) return { winner: null, totalTickets: 0, entrants: 0, drawnAt: Date.now() };
    let pick = randomInt(totalTickets);
    let winner = pool[pool.length - 1];
    for (const entry of pool) {
      if (pick < entry.tickets) {
        winner = entry;
        break;
      }
      pick -= entry.tickets;
    }
    return { winner, totalTickets, entrants: pool.length, drawnAt: Date.now() };
  }
}

function readSnapshot(json) {
  const snapshot = JSON.parse(json || '[]');
  return Array.isArray(snapshot) ? { seats: snapshot } : snapshot;
}

module.exports = { Matches };
