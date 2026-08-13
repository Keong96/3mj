# 使用轻量级 Node.js 镜像
FROM node:18-alpine

# 设置工作目录
WORKDIR /app

# 先复制 package.json 以利用 Docker 缓存
COPY package*.json ./

# 安装依赖
RUN npm install --production

# 复制所有源代码
COPY . .

# 暴露容器内部端口 (后端代码监听的是 3000)
EXPOSE 3000

# 启动命令
CMD ["node", "server.js"]
