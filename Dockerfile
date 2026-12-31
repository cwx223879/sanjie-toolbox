# 微信云托管运行镜像：Node 数据服务 + Python 图标识别
FROM node:20-bullseye-slim

# cv2 依赖 libgomp1；headless 版 OpenCV 不需要图形库
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pip libgomp1 \
  && rm -rf /var/lib/apt/lists/* \
  && pip3 install --no-cache-dir opencv-python-headless numpy pillow

WORKDIR /app
COPY server/ ./

# 云托管默认监听 80 端口，健康检查走 /health
ENV PORT=80 \
    PYTHON_BIN=python3

EXPOSE 80
CMD ["node", "index.js"]
