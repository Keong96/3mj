const WebSocket = require('ws');

// 你的服务器 IP
const SERVER_URL = 'ws://193.233.211.238:3001'; 
const ROOM_ID = "DEBUG1"; 

class MahjongBot {
  constructor(username, password) {
    this.username = username;
    this.password = password;
    this.isReady = false; 
    this.hand = [];
    this.seat = null;
    this.ws = new WebSocket(SERVER_URL);

    this.ws.on('open', () => this.onOpen());
    this.ws.on('message', (data) => this.onMessage(JSON.parse(data)));
    this.ws.on('close', () => console.log(`[${this.username}] 连接已断开`));
  }

  send(type, payload) {
    this.ws.send(JSON.stringify({ type, payload }));
  }

  onOpen() {
    console.log(`[${this.username}] 已连接，正在随机匹配...`);
    this.send('C_RANDOM', { 
      username: this.username, 
      config: { stake: 10, minTai: 5, maxTai: 10, turnTime: 10 } 
    });
  }

  onMessage(msg) {
    const { type, payload } = msg;

    switch (type) {
      case 'S_ROOM_UPDATE':
        if (!this.isReady) {
          console.log(`[${this.username}] 收到房间更新，发送 C_READY...`);
          this.send('C_READY', {});
          this.isReady = true; 
        }
        break;

      case 'S_START':
        this.hand = msg.payload.hand;
        this.seat = msg.payload.turn === 0 ? 0 : (this.username === '张三' ? 1 : 2);
        console.log(`[${this.username}] 游戏开始，收到手牌`);
        break;

      case 'S_DRAW':
      case 'S_YOUR_DRAW':
        const drawnCard = msg.payload.card;
        this.hand.push(drawnCard);
        console.log(`[${this.username}] 摸牌: ${drawnCard.t}${drawnCard.v}`);
        this.think();
        break;

      case 'S_ACTION_REQ':
        // 收到动作请求：胡、碰、杠、过
        this.handleAction(msg.payload.actions);
        break;

      case 'S_FEI_DUN':
        if (msg.payload.seat === this.seat) {
          console.log(`[${this.username}] 补牌成功，继续思考...`);
        }
        break;

      case 'S_WIN':
        console.log(`[战报] 赢家: ${msg.payload.winner}, 台数: ${msg.payload.tai}, 金额: ${msg.payload.amount}`);
        break;

      case 'S_GAME_OVER':
        console.log(`[战报] 游戏流局`);
        break;
    }
  }

  think() {
    // 模拟 1 秒思考
    setTimeout(() => {
      // 1. 检查是否有飞 (Joker)
      const feiIdx = this.hand.findIndex(c => c.t === 'J');
      if (feiIdx > -1) {
        console.log(`[${this.username}] 发现飞！执行【顿飞】补牌`);
        const feiCard = this.hand[feiIdx];
        this.send('C_DISCARD', { card: feiCard });
        return;
      }

      // 2. 否则打出最后一张牌
      const card = this.hand.pop();
      console.log(`[${this.username}] 出牌: ${card.t}${card.v}`);
      this.send('C_DISCARD', { card });
    }, 1000);
  }

  handleAction(actions) {
    setTimeout(() => {
      // 优先级：胡 > 杠 > 碰 > 过
      if (actions.includes('HU')) {
        console.log(`[${this.username}] 检测到可以【胡】，立即行动！`);
        this.send('C_ACTION', { action: 'HU' });
      } else if (actions.includes('KONG')) {
        this.send('C_ACTION', { action: 'KONG' });
      } else if (actions.includes('PONG')) {
        this.send('C_ACTION', { action: 'PONG' });
      } else {
        this.send('C_ACTION', { action: 'PASS' });
      }
    }, 500);
  }
}

// 依次启动三位玩家
const bots = [
  new MahjongBot('小李', 'mj_pass'),
  new MahjongBot('张三', 'mj_pass'),
  new MahjongBot('老王', 'mj_pass')
];