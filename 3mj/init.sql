-- 开启加密扩展
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. 用户表 (Users)
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(50) UNIQUE NOT NULL,
  password TEXT NOT NULL, -- 存储加密后的哈希字符串
  balance DECIMAL(15, 2) DEFAULT 10000.00,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 2. 交易流水表 (Transactions)
CREATE TABLE IF NOT EXISTS transactions (
  id SERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  amount DECIMAL(15, 2) NOT NULL,
  -- type: 'DEPOSIT', 'WITHDRAW', 'GAME_WIN', 'GAME_LOSS'
  type VARCHAR(20) NOT NULL,
  game_id INT, -- 关联 games 表的 id
  balance_before DECIMAL(15, 2) NOT NULL,
  balance_after DECIMAL(15, 2) NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 3. 游戏留底表 (Games)
CREATE TABLE IF NOT EXISTS games (
  id SERIAL PRIMARY KEY,
  dealer_id INT REFERENCES users(id),
  winner_ids INT[] DEFAULT '{}', -- 支持一炮多响 (存储用户ID数组)
  -- player_data 存储本局所有人的牌型快照、花牌、台数详情
  -- 格式: [{"id":1, "seat":0, "hand":[], "flowers":[], "exposed":[], "tai":7}, ...]
  player_data JSONB NOT NULL,
  start_time TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
  end_time TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 索引
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_games_start_time ON games(start_time);

-- 4. 预设机器人 (初始密码设为 'mj_pass')
INSERT INTO users (username, password, balance) 
VALUES 
('小李', crypt('mj_pass', gen_salt('bf')), 10000.00),
('张三', crypt('mj_pass', gen_salt('bf')), 10000.00),
('老王', crypt('mj_pass', gen_salt('bf')), 10000.00)
ON CONFLICT (username) DO NOTHING;