const WebSocket = require('ws');
const { Pool } = require('pg');
const { v4: uuidv4 } = require('uuid');

const pool = new Pool({
  user: process.env.DB_USER || 'postgres',
  host: process.env.DB_HOST || 'localhost',
  database: process.env.DB_NAME || 'mahjong_db',
  password: process.env.DB_PASSWORD || 'mj_password',
  port: process.env.DB_PORT || 5432,
});

const wss = new WebSocket.Server({ port: 3000 });
const rooms = {};
const clients = new Map();

const ACTION_PRIORITY = {
  'HU': 4,
  'KONG': 3,
  'PONG': 2,
  'CHOW': 1,
  'PASS': 0
};

function createDeck() {
  let deck = [];
  for (let v = 1; v <= 9; v++) {
    for (let i = 0; i < 4; i++) deck.push({ t: 'S', v: v });
  }
  ['E', 'S', 'W', 'N', 'Z', 'F', 'B'].forEach(v => {
    for (let i = 0; i < 4; i++) deck.push({ t: 'H', v: v });
  });
  for (let i = 0; i < 4; i++) deck.push({ t: 'J', v: 'Fei' });
  for (let i = 1; i <= 12; i++) deck.push({ t: 'FL', v: i });

  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function findPair(hand, jokers) {
  if ((hand.length + jokers) % 3 !== 2) return false;

  const cards = [...hand].sort((a, b) => a.t.localeCompare(b.t) || a.v - b.v);
  const uniqueCards = [...new Set(cards.map(c => `${c.t}${c.v}`))];

  if (jokers >= 2) {
    if (isAllSets(cards, jokers - 2)) return true;
  }

  if (jokers >= 1) {
    for (let s of uniqueCards) {
      let temp = [...cards];
      removeOne(temp, s);
      if (isAllSets(temp, jokers - 1)) return true;
    }
  }

  for (let s of uniqueCards) {
    let temp = [...cards];
    if (countIn(temp, s) >= 2) {
      removeOne(temp, s);
      removeOne(temp, s);
      if (isAllSets(temp, jokers)) return true;
    }
  }

  return false;
}

function isAllSets(cards, js) {
  if (cards.length === 0 && js === 0) return true;

  if (cards.length === 0 && js % 3 === 0) return true;

  const c = cards[0];
  const s = `${c.t}${c.v}`;

  if (countIn(cards, s) >= 3) {
    let temp = [...cards];
    removeN(temp, s, 3);
    if (isAllSets(temp, js)) return true;
  }

  if (countIn(cards, s) >= 2 && js >= 1) {
    let temp = [...cards];
    removeN(temp, s, 2);
    if (isAllSets(temp, js - 1)) return true;
  }

  if (js >= 2) {
    let temp = [...cards];
    removeN(temp, s, 1);
    if (isAllSets(temp, js - 2)) return true;
  }

  if (c.t === 'S') {
    const v = c.v;
    const s1 = `${c.t}${v + 1}`;
    const s2 = `${c.t}${v + 2}`;

    if (hasCard(cards, s1) && hasCard(cards, s2)) {
      let temp = [...cards];
      removeOne(temp, s);
      removeOne(temp, s1);
      removeOne(temp, s2);
      if (isAllSets(temp, js)) return true;
    }

    if (hasCard(cards, s1) && js >= 1) {
      let temp = [...cards];
      removeOne(temp, s);
      removeOne(temp, s1);
      if (isAllSets(temp, js - 1)) return true;
    }

    if (hasCard(cards, s2) && js >= 1) {
      let temp = [...cards];
      removeOne(temp, s);
      removeOne(temp, s2);
      if (isAllSets(temp, js - 1)) return true;
    }

    if (js >= 2) {
      let temp = [...cards];
      removeOne(temp, s);
      if (isAllSets(temp, js - 2)) return true;
    }
  }

  return false;
}

function countIn(cards, s) {
  return cards.filter(c => `${c.t}${c.v}` === s).length;
}

function hasCard(cards, s) {
  return cards.some(c => `${c.t}${c.v}` === s);
}

function removeOne(cards, s) {
  const idx = cards.findIndex(c => `${c.t}${c.v}` === s);
  if (idx > -1) {
    cards.splice(idx, 1);
    return true;
  }
  return false;
}

function removeN(cards, s, n) {
  for (let i = 0; i < n; i++) {
    removeOne(cards, s);
  }
}

wss.on('connection', (ws) => {
  ws.on('message', async (msg) => {
    try {
      const { type, payload } = JSON.parse(msg);
      switch (type) {
        case 'C_CREATE': handleCreate(ws, payload); break;
        case 'C_JOIN': handleJoin(ws, payload); break;
        case 'C_LIST': handleList(ws); break;
        case 'C_RANDOM': handleRandom(ws, payload); break;
        case 'C_READY': handleReady(ws); break;
        case 'C_DISCARD': handleDiscard(ws, payload); break;
        case 'C_ACTION': handleAction(ws, payload); break;
      }
    } catch (e) { console.error(e); }
  });

  ws.on('close', () => {
    const data = clients.get(ws);
    if (data) {
      const room = rooms[data.roomId];
      if (room) {
        room.players = room.players.filter(p => p.ws !== ws);
        if (room.players.length === 0) delete rooms[data.roomId];
        else broadcast(data.roomId, 'S_ROOM_UPDATE', { players: room.players.map(p => ({ name: p.name, ready: p.ready })) });
      }
      clients.delete(ws);
    }
  });
});

async function handleCreate(ws, payload) {
  const { username, config } = payload;
  
  // const roomId = uuidv4().substring(0, 6).toUpperCase();
  const roomId = "DEBUG1"; 
  
  rooms[roomId] = {
    id: roomId, 
    status: 'WAITING', 
    stake: (config && config.stake) ? config.stake : 1,
    config: config,
    players: [], 
    deck: [], 
    turn: 0, 
    timer: null,
    lastDiscard: null, 
    pendingActions: [], 
    actionCandidates: []
  };

  console.log(`[Server] 房间 ${roomId} 创建成功`);
  await handleJoin(ws, { roomId, username });
}

async function handleJoin(ws, { roomId, username }) {
  const room = rooms[roomId];
  if (!room || room.players.length >= 3 || room.status !== 'WAITING') return;
  const user = await pool.query('SELECT * FROM users WHERE username = $1', [username]);
  if (user.rows.length === 0) return;
  const p = {
    ws, id: user.rows[0].id, name: username, seat: room.players.length,
    hand: [], flowers: [], ready: false, exposed: []
  };
  room.players.push(p);
  clients.set(ws, { roomId, seat: p.seat });
  broadcast(roomId, 'S_ROOM_UPDATE', { 
    players: room.players.map(p => ({ name: p.name, ready: p.ready })) 
  });
}

function handleList(ws) {
  const list = Object.values(rooms).filter(r => r.status === 'WAITING').map(r => ({ id: r.id, count: r.players.length, stake: r.stake }));
  ws.send(JSON.stringify({ type: 'S_LIST', list }));
}

async function handleRandom(ws, payload) {
  const { username, config } = payload;
  const targetStake = config ? config.stake : 1;

  // 1. 寻找正在等待、人不满 3 个、且底分相同的房间
  const room = Object.values(rooms).find(r => 
    r.status === 'WAITING' && 
    r.players.length < 3 && 
    r.stake === targetStake
  );

  if (room) {
    // 2. 找到就加入
    console.log(`[Server] ${username} 随机进入房间: ${room.id}`);
    await handleJoin(ws, { roomId: room.id, username });
  } else {
    // 3. 没找到就创建
    console.log(`[Server] 无匹配房间，${username} 正在创建新房`);
    await handleCreate(ws, payload);
  }
}

function handleReady(ws) {
  const data = clients.get(ws);
  if (!data) return;
  const room = rooms[data.roomId];
  room.players[data.seat].ready = true;
  if (room.players.length === 3 && room.players.every(p => p.ready)) startGame(data.roomId);
  else broadcast(data.roomId, 'S_ROOM_UPDATE', { players: room.players.map(p => ({ name: p.name, ready: p.ready })) });
}

function startGame(roomId) {
  const room = rooms[roomId];
  room.status = 'PLAYING';
  room.deck = createDeck();
  room.players.forEach((p, i) => {
    p.hand = room.deck.splice(0, i === 0 ? 14 : 13);
    initialFlowerReplacement(room, p);
  });
  room.players.forEach(p => p.ws.send(JSON.stringify({ type: 'S_START', hand: p.hand, flowers: p.flowers, turn: 0, deckCount: room.deck.length })));
  
  // 庄家初始检查
  const dealer = room.players[0];
  const js = dealer.flowers.filter(f => f.t === 'J').length;
  if (findPair(dealer.hand, js)) dealer.ws.send(JSON.stringify({ type: 'S_ACTION_REQ', actions: ['HU'] }));
  
  startTurnTimer(roomId);
}

function initialFlowerReplacement(room, p) {
  while (true) {
    // 检查手牌里有没有花牌 (FL) 或者 飞 (J)
    // 马来西亚 3-Ka 规则：开局手里的飞也要直接“顿”出来补牌
    let idx = p.hand.findIndex(c => c.t === 'FL' || c.t === 'J');
    
    if (idx === -1) break; // 手里没花了，退出循环

    const flowerCard = p.hand.splice(idx, 1)[0];
    p.flowers.push(flowerCard);
    
    // 从定死的牌堆里拿一张补上
    if (room.deck.length > 0) {
      p.hand.push(room.deck.shift());
    } else {
      // 极小概率：补牌补到流局
      break;
    }
  }
}

function processSpecialDraw(roomId, seat, reason) {
  const room = rooms[roomId];
  const p = room.players[seat];

  if (room.deck.length === 0) {
    broadcast(roomId, 'S_GAME_OVER', { reason: 'DRAW', allStates: room.players.map(p => ({ seat: p.seat, hand: p.hand })) });
    delete rooms[roomId];
    return;
  }

  const newCard = room.deck.shift();


  if (newCard.t === 'FL') {
    p.flowers.push(newCard);
    
    broadcast(roomId, 'S_FLOWER_UPDATE', { 
      seat: seat, 
      card: newCard, 
      reason: 'REPLACEMENT', 
      deckLeft: room.deck.length 
    });

    return processSpecialDraw(roomId, seat, 'REPLACEMENT');
  }

  p.hand.push(newCard);

  p.ws.send(JSON.stringify({ 
    type: 'S_DRAW', 
    payload: { card: newCard, deckLeft: room.deck.length, reason: reason } 
  }));


  broadcast(roomId, 'S_PLAYER_DRAWING', { 
    seat: seat, 
    deckLeft: room.deck.length,
    reason: reason
  });

  checkSelfActions(roomId, seat);
}

function checkSelfActions(roomId, seat) {
  const room = rooms[roomId];
  const p = room.players[seat];
  let actions = [];

  const tai = calculateTai(p, room);
  const jokers = p.hand.filter(c => c.t === 'J').length;
  const pureHand = p.hand.filter(c => c.t !== 'J');

  if (findPair(pureHand, jokers) && tai >= room.config.minTai) {
    actions.push('HU');
  }

  const counts = {};
  pureHand.forEach(c => { const s = `${c.t}${c.v}`; counts[s] = (counts[s] || 0) + 1; });
  
  const hasAnKong = Object.keys(counts).some(s => (counts[s] + jokers) >= 4);

  const hasBuKong = p.exposed.some(g => 
    g.t === 'PONG' && (counts[`${g.card.t}${g.card.v}`] >= 1 || jokers >= 1)
  );

  if (hasAnKong || hasBuKong) {
    actions.push('KONG');
  }

  if (actions.length > 0) {
    p.ws.send(JSON.stringify({ type: 'S_ACTION_REQ', actions }));
  }
}

function startTurnTimer(roomId) {
  const room = rooms[roomId];
  if (room.timer) clearInterval(room.timer);
  let sec = 10;
  room.timer = setInterval(() => {
    broadcast(roomId, 'S_TIMER', { sec, turn: room.turn });
    if (sec-- <= 0) {
      clearInterval(room.timer);
      autoDiscard(roomId);
    }
  }, 1000);
}

function autoDiscard(roomId) {
  const room = rooms[roomId];
  const p = room.players[room.turn];
  handleDiscard(p.ws, { card: p.hand[p.hand.length - 1] });
}

function handleDiscard(ws, { card }) {
  const { roomId, seat } = clients.get(ws);
  const room = rooms[roomId];
  const p = room.players[seat];

  if (card.t === 'J') {
    removeCardFromHand(p, card);
    p.flowers.push(card);
    broadcast(roomId, 'S_FEI_DUN', { seat, card });
    return drawCard(roomId);
  }

  p.hand = removeCardFromHand(p.hand, card);
  room.lastDiscard = { card, seat };
  room.status = 'ACTION_WINDOW';
  room.pendingActions = [];
  
  broadcast(roomId, 'S_DISCARDED', { seat, card });

  const candidates = checkCandidates(roomId, card, seat);
  if (candidates.length > 0) {
    room.actionCandidates = candidates;
    startActionTimer(roomId);
  } else {
    setTimeout(() => nextTurn(roomId), 500);
  }
}

function checkPong(hand, card, jokers) {
  const naturalCount = hand.filter(c => `${c.t}${c.v}` === `${card.t}${card.v}`).length;
  return (naturalCount + jokers) >= 2 && naturalCount >= 1; 
}

function checkKong(hand, card, jokers) {
  const naturalCount = hand.filter(c => `${c.t}${c.v}` === `${card.t}${card.v}`).length;
  return (naturalCount + jokers) >= 3 && naturalCount >= 1;
}

function checkChow(hand, card, jokers) {
  if (card.t !== 'S') return false;

  const v = card.v;
  const s = card.t;

  const combinations = [
    [v - 2, v - 1],
    [v - 1, v + 1],
    [v + 1, v + 2]
  ];

  for (let combo of combinations) {
    let neededV1 = combo[0];
    let neededV2 = combo[1];

    if (neededV1 < 1 || neededV1 > 9 || neededV2 < 1 || neededV2 > 9) {
      continue;
    }

    let hasV1 = hand.some(c => c.t === s && c.v === neededV1);
    let hasV2 = hand.some(c => c.t === s && c.v === neededV2);

    let matchCount = 0;
    if (hasV1) matchCount++;
    if (hasV2) matchCount++;

    if (matchCount + jokers >= 2) {
      return true;
    }
  }

  return false;
}

function handleAction(ws, { action }) {
  const data = clients.get(ws);
  if (!data) return;
  const room = rooms[data.roomId];
  if (room.status !== 'ACTION_WINDOW' && action !== 'HU') return;
  room.pendingActions.push({ seat: data.seat, action });
  if (room.actionCandidates.every(c => room.pendingActions.some(pa => pa.seat === c))) resolveActions(data.roomId);
}

function resolveActions(roomId) {
  const room = rooms[roomId];
  clearInterval(room.timer);

  const validActs = room.pendingActions.filter(a => a.action !== 'PASS');

  if (validActs.length === 0) {
    return nextTurn(roomId);
  }

  const huActions = validActs.filter(a => a.action === 'HU');
  if (huActions.length > 0) {
    const winnerSeats = huActions.map(a => a.seat);
    return handleWin(roomId, winnerSeats); 
  }

  validActs.sort((a, b) => {
    const priority = { 'KONG': 3, 'PONG': 2, 'CHOW': 1 };
    if (priority[b.action] !== priority[a.action]) {
      return priority[b.action] - priority[a.action];
    }

    const distA = (a.seat - room.turn + 3) % 3;
    const distB = (b.seat - room.turn + 3) % 3;
    return distA - distB;
  });

  const winner = validActs[0];
  executeAction(roomId, winner.seat, winner.action);
}

function executeAction(roomId, seat, type) {
  const room = rooms[roomId];
  const p = room.players[seat];
  const card = room.lastDiscard ? room.lastDiscard.card : null;
  
  if (type === 'HU') return handleWin(roomId, [seat]);

  room.turn = seat;

  if (type === 'PONG') {
    const cardStr = `${card.t}${card.v}`;
    removeOne(p.hand, cardStr);
    removeOne(p.hand, cardStr);
    p.exposed.push({ t: 'PONG', card });
    broadcast(roomId, 'S_ACTION_DONE', { seat, type, card });
    room.status = 'PLAYING';
    startTurnTimer(roomId);
  } 
  else if (type === 'KONG') {
    let finalCard = null;
    let jsUsed = 0;
  
    if (room.status === 'ACTION_WINDOW') {
      finalCard = card;
      const cardStr = `${card.t}${card.v}`;
      const naturalInHand = p.hand.filter(c => `${c.t}${c.v}` === cardStr).length;
      
      jsUsed = Math.max(0, 3 - naturalInHand);
      
      for (let i = 0; i < naturalInHand; i++) {
        removeOne(p.hand, cardStr);
      }

      for (let i = 0; i < jsUsed; i++) {
        removeOne(p.hand, 'JFei');
      }

      p.exposed.push({ t: 'KONG', card: finalCard, jsUsed: jsUsed });
    } 

    else {
      const buIdx = p.exposed.findIndex(g => g.t === 'PONG' && (p.hand.some(hc => `${hc.t}${hc.v}` === `${g.card.t}${g.card.v}`) || p.hand.some(hc => hc.t === 'J')));
      
      if (buIdx > -1) {
        finalCard = p.exposed[buIdx].card;
        const cardStr = `${finalCard.t}${finalCard.v}`;
        
        if (removeOne(p.hand, cardStr)) {
          jsUsed = 0;
        } else {
          removeOne(p.hand, 'JFei');
          jsUsed = 1;
        }
        p.exposed[buIdx].t = 'KONG';
        p.exposed[buIdx].jsUsed = (p.exposed[buIdx].jsUsed || 0) + jsUsed;
      } 
      else {
        const counts = {};
        p.hand.forEach(hc => { 
          if (hc.t !== 'J') {
            const s = `${hc.t}${hc.v}`;
            counts[s] = (counts[s] || 0) + 1;
          }
        });
        const jokers = p.hand.filter(hc => hc.t === 'J').length;

        const targetStr = Object.keys(counts).find(s => (counts[s] + jokers) >= 4);
        const targetCard = p.hand.find(hc => `${hc.t}${hc.v}` === targetStr);
        finalCard = targetCard;
  
        const naturalCount = counts[targetStr];
        jsUsed = Math.max(0, 4 - naturalCount);
  
        for (let i = 0; i < naturalCount; i++) {
          removeOne(p.hand, targetStr);
        }
        for (let i = 0; i < jsUsed; i++) {
          removeOne(p.hand, 'JFei');
        }
        p.exposed.push({ t: 'KONG', card: finalCard, jsUsed: jsUsed, isDark: true });
      }
    }
  
    broadcast(roomId, 'S_ACTION_DONE', { seat, type: 'KONG', card: finalCard });

    processSpecialDraw(roomId, seat, 'KONG_REPLACEMENT');
  }
  else if (type === 'CHOW') {
    p.exposed.push({ t: 'CHOW', card });
    broadcast(roomId, 'S_ACTION_DONE', { seat, type: 'CHOW', card });
    room.status = 'PLAYING';
    startTurnTimer(roomId);
  }
}

function nextTurn(roomId) {
  const room = rooms[roomId];
  room.turn = (room.turn + 1) % 3;
  drawCard(roomId);
}

function drawCard(roomId) {
  const room = rooms[roomId];
  
  if (room.deck.length === 0) {
    const allStates = room.players.map(p => ({ seat: p.seat, hand: p.hand }));
    broadcast(roomId, 'S_GAME_OVER', { reason: 'DRAW', allStates });
    delete rooms[roomId];
    return;
  }

  const p = room.players[room.turn];
  const card = room.deck.shift();

  if (card.t === 'FL') {
    p.flowers.push(card);
    broadcast(roomId, 'S_FLOWER_UPDATE', { seat: p.seat, flowers: p.flowers, deckLeft: room.deck.length });
    return drawCard(roomId);
  }

  p.hand.push(card);
  
  p.ws.send(JSON.stringify({ 
    type: 'S_DRAW', 
    payload: { card, deckLeft: room.deck.length } 
  }));

  broadcast(roomId, 'S_PLAYER_DRAWING', { 
    seat: p.seat, 
    deckLeft: room.deck.length 
  });


  let actions = [];
  const tai = calculateTai(p, room);
  const jokers = p.hand.filter(c => c.t === 'J').length;
  const pureHand = p.hand.filter(c => c.t !== 'J');

  if (findPair(pureHand, jokers) && tai >= room.config.minTai) {
    actions.push('HU');
  }

  const handCounts = {};
  p.hand.forEach(c => {
    const key = `${c.t}${c.v}`;
    handCounts[key] = (handCounts[key] || 0) + 1;
  });
  const hasAnKong = Object.values(handCounts).some(count => count === 4);

  const hasBuKong = p.exposed.some(group => 
    group.type === 'PONG' && `${group.card.t}${group.card.v}` === `${card.t}${card.v}`
  );

  if (hasAnKong || hasBuKong) {
    actions.push('KONG');
  }

  if (actions.length > 0) {
    p.ws.send(JSON.stringify({ type: 'S_ACTION_REQ', actions }));
  }

  startDiscardTimer(roomId);
}

async function handleWin(roomId, winnerSeat) {
  const room = rooms[roomId];
  const winner = room.players[winnerSeat];
  
  const tai = calculateTai(winner, room);
  let stakePerTai = room.config.stake;
  let finalAmount = (tai >= room.config.maxTai) ? (room.config.maxTai * 2 * stakePerTai) : (tai * stakePerTai);

  await updateDatabaseBalances(room, winnerSeat, finalAmount);

  broadcast(roomId, 'S_WIN', {
    winner: winner.name,
    tai: tai,
    amount: finalAmount,

    allPlayers: room.players.map(p => ({
      seat: p.seat,
      hand: p.hand,
      flowers: p.flowers,
      exposed: p.exposed
    }))
  });

  delete rooms[roomId];
}

function calculateTai(player, room) {
  let tai = 0;

  tai += player.flowers.length;

  const jokers = player.hand.filter(c => c.t === 'J').length;
  const pureHand = player.hand.filter(c => c.t !== 'J');
  const handTriplets = findTripletsInHand(pureHand, jokers);


  const allTriplets = [...player.exposed, ...handTriplets];

  allTriplets.forEach(group => {
    if (group.t === 'PONG' || group.t === 'KONG') {
      const val = group.card.v;
      const type = group.card.t;

      if (type === 'H') {
        if (['Z', 'F', 'B'].includes(val)) {
          tai += 1;
        }
        else if (val === 'E') {
          tai += (player.seat === 0) ? 2 : 1;
        }
        else if (val === 'N') {
          tai += 1;
        }
        else if (val === 'S' && player.seat === 1) {
          tai += 1;
        }
        else if (val === 'W' && player.seat === 2) {
          tai += 1;
        }
      }
    }
  });

  // 4. 清一色检查 (清一色在马来西亚 3-Ka 通常直接算满番 10 台)
  if (checkFullSuit(player.hand, player.exposed, room.config.suitType)) {
    return room.config.maxTai;
  }

  return tai;
}

function findTripletsInHand(pureHand, jokers) {
  let triplets = [];
  let tempHand = [...pureHand].sort((a, b) => a.v - b.v || a.t.localeCompare(b.t));
  let js = jokers;

  const uniqueCards = [...new Set(tempHand.map(c => `${c.t}${c.v}`))];
  
  uniqueCards.forEach(cardStr => {
    let count = tempHand.filter(c => `${c.t}${c.v}` === cardStr).length;

    if (count >= 3) {
      const card = tempHand.find(c => `${c.t}${c.v}` === cardStr);
      triplets.push({ t: 'PONG', card: card, isDark: true });
    } else if (count === 2 && js >= 1) {
      const card = tempHand.find(c => `${c.t}${c.v}` === cardStr);
      triplets.push({ t: 'PONG', card: card, isDark: true });
      js--;
    } else if (count === 1 && js >= 2) {
      const card = tempHand.find(c => `${c.t}${c.v}` === cardStr);
      triplets.push({ t: 'PONG', card: card, isDark: true });
      js -= 2;
    }
  });
  
  return triplets;
}

function checkFullSuit(hand, exposed, suitType) {
  const exposedAllSuit = exposed.every(g => g.card.t === suitType);
  const handAllSuit = hand.every(c => c.t === suitType || c.t === 'J');
  
  return exposedAllSuit && handAllSuit;
}

function broadcast(roomId, type, data) {
  const room = rooms[roomId];
  if (room) {
    const message = JSON.stringify({ type: type, payload: data });
    room.players.forEach(p => p.ws.send(message));
  }
}

console.log('Server running on port 3000');