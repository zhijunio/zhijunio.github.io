---
title: "Ubuntu VPS 自托管服务部署指南：系统初始化、Docker 与 Nginx"
date: 2026-12-10 08:00:00+08:00
slug: "ubuntu-vps-docker-nginx"
cover: "cover.webp"
description: "使用 Ubuntu 24.04 LTS 初始化 VPS，配置 SSH、Fail2ban、Swap、mise、Node.js 24、Docker、Nginx 和 HTTPS。"
---

本文以 Ubuntu 24.04 LTS 为例：从一台新 VPS 开始，把容器服务通过 Nginx 以 HTTPS 发布。主线到[部署验收](#部署验收)结束；不需要 Hermes Agent 可以跳过安装。

首次初始化使用 root。完成 SSH 配置后，日常操作使用 zhijunio，并通过 sudo 管理系统。

## 更新系统与设置时区

先在 VPS 商家面板安装 Ubuntu 24.04 LTS。暂时只开放 SSH 端口。部署网站时再开放 80 和 443 端口。

以 root 登录后更新系统、安装常用工具，并设置主机名和时区：

~~~bash
apt update
apt full-upgrade -y
apt install -y ca-certificates curl git jq vim-tiny

hostnamectl set-hostname vps.zhijun.io
timedatectl set-timezone Asia/Shanghai
timedatectl set-ntp true
systemctl enable --now systemd-timesyncd

timedatectl status
~~~

Ubuntu 24.04 使用 systemd-timesyncd 同步系统时间。不要同时启动多个时间同步服务。参见 [Ubuntu 时间同步文档](https://ubuntu.com/server/docs/use-timedatectl-and-timesyncd/)。

Ubuntu Server 默认会自动安装安全更新。检查每日更新定时器：

~~~bash
systemctl list-timers 'apt-daily*'
~~~

## 创建 Swap

新装系统且尚无 Swap 时，可创建 2 GB Swap：

~~~bash
fallocate -l 2G /swapfile
chmod 600 /swapfile
mkswap /swapfile
swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab

swapon --show
free -h
~~~

这组命令只执行一次。Swap 用于缓冲短时内存压力，不能代替内存。

## 创建管理用户并配置 SSH

创建日常管理用户，并授予 sudo 权限：

~~~bash
adduser zhijunio
usermod -aG sudo zhijunio
~~~

在本机 Mac 上把已有公钥复制到 VPS。将地址替换为 VPS 的 IP 或域名：

~~~bash
ssh-copy-id -i ~/.ssh/id_ed25519 zhijunio@vps.zhijun.io
~~~

先在新终端验证密钥登录和 sudo：

~~~bash
ssh -i ~/.ssh/id_ed25519 zhijunio@vps.zhijun.io
sudo whoami
~~~

确认 sudo whoami 输出 root 后，再禁用 root 和密码登录。保持当前 SSH 会话打开，以便出现问题时恢复配置。

以 zhijunio 登录后，创建 SSH 配置文件：

~~~bash
sudo tee /etc/ssh/sshd_config.d/00-vps-hardening.conf > /dev/null <<'EOF'
PubkeyAuthentication yes
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF

sudo sshd -t
sudo systemctl reload ssh
~~~

sshd -t 没有报错后，另开终端再次验证 zhijunio 可以登录。

## 安装 Fail2ban

Fail2ban 会在短时间内多次认证失败后封禁来源 IP：

~~~bash
sudo apt install -y fail2ban python3-systemd

sudo tee /etc/fail2ban/jail.d/sshd.local > /dev/null <<'EOF'
[sshd]
enabled = true
backend = systemd
maxretry = 5
findtime = 10m
bantime = 1h
EOF

sudo systemctl enable --now fail2ban
sudo fail2ban-client status sshd
~~~

如果 SSH 使用非默认端口，在 sshd 配置段增加 port = 实际端口。

## 安装 mise

以 zhijunio 登录后安装 mise，并启用 Bash：

~~~bash
curl -fsSL https://mise.run | sh

grep -qxF 'eval "$(~/.local/bin/mise activate bash)"' ~/.bashrc \
  || echo 'eval "$(~/.local/bin/mise activate bash)"' >> ~/.bashrc

source ~/.bashrc
mise --version
~~~

mise 是用户级工具。不要用 root 安装，否则配置会进入 root 的家目录。

## 安装 Node.js 24

使用 mise 安装 Node.js 24，并将它设为 zhijunio 的默认版本：

~~~bash
mise use --global node@24

node --version
npm --version
~~~

`node@24` 表示 Node.js 24.x 最新版本。mise 会从 Node.js 官方构建下载并管理 Node.js，同时提供 npm。

## 配置防火墙

在 VPS 商家面板中允许 SSH 端口。部署网站后，再允许 TCP 80 和 443。

如果使用 UFW，先放行 SSH 和 Nginx，再启用防火墙：

~~~bash
sudo apt install -y ufw
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status
~~~

Docker 发布的容器端口可能绕过 UFW。容器服务只需要由 Nginx 访问时，将端口绑定到 127.0.0.1。不要把 UFW 当作 Docker 入站流量的唯一防护。详见 [Docker 防火墙说明](https://docs.docker.com/engine/network/packet-filtering-firewalls)。

![Docker 公网端口可能绕过 UFW，应限制为本机绑定并由 Nginx 访问](/images/ubuntu-vps-docker-nginx/01-docker-port-boundary.webp)

## 安装 Docker

以 zhijunio 登录，使用 sudo 添加 Docker 官方软件源并安装 Docker Engine 和 Compose 插件：

~~~bash
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
  -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

sudo tee /etc/apt/sources.list.d/docker.sources > /dev/null <<'EOF'
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: noble
Components: stable
Architectures: amd64
Signed-By: /etc/apt/keyrings/docker.asc
EOF

sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io \
  docker-buildx-plugin docker-compose-plugin

sudo systemctl enable --now docker
sudo docker run --rm hello-world
~~~

如果 VPS 使用 ARM64，将软件源中的 amd64 改为 arm64。

默认使用 sudo 运行 Docker。若将 zhijunio 加入 docker 组，可以免 sudo 运行 Docker，但该组拥有 root 级权限：

~~~bash
sudo usermod -aG docker zhijunio
~~~

加入后重新登录才会生效。

创建供自托管服务共用的 Docker 网络：

~~~bash
sudo docker network create vps
~~~

Docker 默认日志可能持续占用磁盘。新装 Docker 时可将默认日志驱动设为 local：

~~~bash
sudo install -d -m 0755 /etc/docker
sudo tee /etc/docker/daemon.json > /dev/null <<'EOF'
{
  "log-driver": "local"
}
EOF
sudo systemctl restart docker
~~~

如果 daemon.json 已有内容，先备份并合并配置，不要直接覆盖。

## 安装 Nginx

以 zhijunio 登录后安装 Nginx：

~~~bash
sudo apt install -y nginx
sudo systemctl enable --now nginx
sudo nginx -t
curl -I http://127.0.0.1
~~~

在浏览器访问 http://VPS_IP，应看到 Nginx 默认页面。

## 配置 Cloudflare DNS API 证书

本节以 Cloudflare 管理 DNS、acme.sh 申请 Let's Encrypt 证书为例。泛域名证书需要 DNS 验证。Cloudflare API Token 只授予目标域名的 DNS 编辑权限。不要把真实 Token 写入文章、Compose 文件或 Git 仓库。

以下命令以 root 执行，让证书文件写入系统目录，并由 root 的计划任务续期：

~~~bash
sudo -i

export GIT_EMAIL=zhijun.lab@gmail.com

export CF_Token='Cloudflare_DNS_Edit_Token'
export CF_Account_ID='Cloudflare_Account_ID'

curl -fsSL https://get.acme.sh | sh -s "email=$GIT_EMAIL"

# 申请证书（支持通配符域名）
~/.acme.sh/acme.sh --issue --server letsencrypt --dns dns_cf -d zhijun.io -d "*.zhijun.io"

sudo install -d -m 700 /etc/nginx/ssl

sudo cp ~/.acme.sh/zhijun.io_ecc/{zhijun.io.cer,zhijun.io.key,fullchain.cer,ca.cer} /etc/nginx/ssl/

# 安装证书并设置自动续期
sudo ~/.acme.sh/acme.sh --installcert -d zhijun.io -d *.zhijun.io \
  --cert-file /etc/nginx/ssl/zhijun.io.cer \
  --key-file /etc/nginx/ssl/zhijun.io.key \
  --fullchain-file /etc/nginx/ssl/fullchain.cer \
  --ca-file /etc/nginx/ssl/ca.cer \
  --reloadcmd "nginx -s reload"
~~~

acme.sh 会添加自动续期任务。申请证书时显式指定 letsencrypt，避免使用其他默认 CA。

## 配置 Nginx 反向代理

创建 Nginx 站点配置。将域名和端口替换为实际值：

~~~bash
sudo tee ~/docker/memos.zhijun.io.conf > /dev/null <<'EOF'
server {
    listen 80;
    listen [::]:80;
    server_name memos.zhijun.io;

    return 301 https://$host$request_uri;
}

server {
    listen          443 ssl;
    server_name     memos.zhijun.io;
    client_max_body_size 10m;

    ssl_certificate      /etc/nginx/ssl/fullchain.cer;
    ssl_certificate_key  /etc/nginx/ssl/zhijun.io.key;

    ssl_session_cache    shared:SSL:1m;
    ssl_session_timeout  5m;

    ssl_ciphers  HIGH:!aNULL:!MD5;
    ssl_prefer_server_ciphers  on;

    location / {
        proxy_pass http://127.0.0.1:5230;

        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header REMOTE-HOST $remote_addr;
        proxy_buffering off;
    }
}
EOF

sudo ln -s ~/docker/memos.zhijun.io.conf \
  /etc/nginx/sites-enabled/memos.zhijun.io.conf
sudo nginx -t
sudo systemctl reload nginx
~~~

### 部署验收

- **SSH**：保留原会话，在另一个终端用新建的管理用户和密钥登录，确认能使用 sudo。
- **容器**：确认应用端口只绑定本机（示例是 127.0.0.1:5230），不要直接暴露到公网。
- **外网**：Nginx 配置检查通过后，用浏览器从外网打开你自己的 HTTPS 域名（本文示例是 https://memos.zhijun.io），确认页面能打开、证书有效；HTTP 应跳转到 HTTPS。

## 安装 Hermes Agent

这一步是选做项。只部署 Web 服务的话，可以跳到[日常检查](#日常检查)。

以 zhijunio 登录。官方安装脚本会在当前用户下安装 Hermes：

~~~bash
curl -fsSL https://hermesagent.com/install.sh | bash
source ~/.bashrc
hermes setup
~~~

配置模型后运行 hermes 测试对话。只有需要 Hermes 使用 Docker 终端隔离时，才授予它 Docker 套接字权限。

## 日常检查

~~~bash
sudo apt update
sudo apt upgrade -y
df -h
free -h
swapon --show
sudo systemctl status nginx docker fail2ban --no-pager
sudo fail2ban-client status sshd
~~~

容器服务只发布需要的端口。使用 Docker Compose 时设置重启策略，并定期备份数据库和应用数据卷。

## 参考文档

- [Ubuntu 时间同步](https://ubuntu.com/server/docs/use-timedatectl-and-timesyncd/)
- [Ubuntu OpenSSH](https://ubuntu.com/server/docs/openssh-server/)
- [Fail2ban SSH 配置](https://fail2ban.dev/guides/ssh/)
- [mise 安装](https://github.com/jdx/mise/blob/main/docs/getting-started.md)
- [mise Node.js](https://mise.jdx.dev/lang/node.html)
- [Docker Engine for Ubuntu](https://docs.docker.com/engine/install/ubuntu/)
- [Docker 日志配置](https://docs.docker.com/engine/logging/configure/)
- [Docker 防火墙](https://docs.docker.com/engine/network/packet-filtering-firewalls)
- [Ubuntu Nginx 配置](https://ubuntu.com/server/docs/how-to/web-services/configure-nginx/)
- [acme.sh Cloudflare DNS API](https://github.com/acmesh-official/acme.sh/wiki/dnsapi#dns_cf)
- [Hermes Agent Quickstart](https://hermesagent.com/docs/getting-started/quickstart)
