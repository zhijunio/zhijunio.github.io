---
title: "ThingsBoard OAuth2 登录源码解析：新手从授权码到平台 JWT"
date: 2026-10-27 14:00:00+08:00
slug: thingsboard-oauth2-login-source
description: "从管理配置、授权码回调到用户映射和 ThingsBoard JWT，带新手读懂 ThingsBoard 的 OAuth2 登录实现。"
---

第一次读 ThingsBoard 的 OAuth2 登录代码，很容易把几个不同的东西混在一起：身份提供方的 access token、ThingsBoard 用户、ThingsBoard 自己签发的 JWT，以及 Spring Security 中的 OAuth2 登录对象。

先记住整条链路：<strong>Spring Security 帮 ThingsBoard 向外部身份提供方完成登录；ThingsBoard 再把外部身份映射到本地用户，并签发自己的平台令牌。</strong>

本文基于 ThingsBoard 本地源码 commit [`d499756`](https://github.com/thingsboard/thingsboard/tree/d499756c8d4ebe0dee37699e5ef4488dde45cdb4)，从配置入口开始追踪授权码登录，并补上适合初学者的组件图和阅读路线。文中的 OAuth2 指 ThingsBoard 作为 OAuth2/OIDC 客户端接入第三方登录，不是 ThingsBoard 为其他应用提供 OAuth2 授权服务器。

如果你还不熟悉 Spring Security 社交登录，可以先看 [Spring Security 实现社交登录：GitHub、Google、Facebook 与 Apple](/posts/spring-security-social-login)。那篇文章从零搭建一个社交登录示例；本文则沿 ThingsBoard 源码，继续看它如何把 Spring Security 登录结果接入自己的用户体系和 JWT 机制。

<!--more-->

## 一、先用一个例子理解 OAuth2 登录

假设用户在 ThingsBoard 登录页点击“使用 GitHub 登录”。ThingsBoard 不会把 GitHub 密码拿过来验证，而是把浏览器重定向到 GitHub。用户在 GitHub 完成授权后，GitHub 把浏览器带回 ThingsBoard，并附上一个短期授权码。

ThingsBoard 后端使用这个授权码向 GitHub 换取外部令牌和用户信息。随后，ThingsBoard 根据配置找到或创建本地用户，最后签发 ThingsBoard 自己的 access token 和 refresh token。

```mermaid
flowchart LR
    A[用户点击第三方登录] --> B[ThingsBoard 创建授权请求]
    B --> C[浏览器跳转到身份提供方]
    C --> D[用户在身份提供方授权]
    D --> E[身份提供方携带授权码回调]
    E --> F[ThingsBoard 后端换取外部身份信息]
    F --> G[查找或创建 ThingsBoard 用户]
    G --> H[签发 ThingsBoard JWT]
    H --> I[重定向回 Web 或移动端]
```

这条链路涉及三种令牌，不能混为一谈：

| 令牌 | 由谁签发 | 用途 |
| --- | --- | --- |
| 身份提供方 access token | GitHub、Google 等外部提供方 | 获取或验证外部用户信息；部分 mapper 会用它调用提供方 API |
| ThingsBoard access token | ThingsBoard | 访问 ThingsBoard API |
| ThingsBoard refresh token | ThingsBoard | 向 ThingsBoard 换取新的平台令牌 |

外部登录完成不代表 ThingsBoard 直接接受外部 access token。平台 API 仍然使用 ThingsBoard 自己签发的令牌。

### 和从零实现的社交登录有什么不同

[Spring Security 社交登录教程](/posts/spring-security-social-login)展示的是一个精简 Web 应用：Spring Security 完成 provider 登录后，应用建立自己的 HTTP Session，并展示用户资料。它不负责本地账号库和业务角色。

ThingsBoard 复用 Spring Security 的 OAuth2 登录协议，但在回调成功后接上了平台自己的身份和令牌体系：动态读取客户端配置，用 mapper 查找或创建 `SecurityUser`，再签发 ThingsBoard access token 和 refresh token。

```mermaid
flowchart LR
    subgraph Demo[社交登录教程示例]
        A[Spring Security 处理 provider 回调] --> B[建立示例应用 HTTP Session]
    end
    subgraph ThingsBoard[ThingsBoard 源码实现]
        C[Spring Security 处理 provider 回调] --> D[Mapper 查找或创建本地用户]
        D --> E[签发 ThingsBoard access 和 refresh token]
    end
```

| 对比点 | 社交登录教程 | ThingsBoard |
| --- | --- | --- |
| 客户端配置 | 环境变量和应用配置注册 provider | 管理界面保存到数据库，运行时动态构造 `ClientRegistration` |
| 登录成功后的身份 | 示例应用的 OAuth2 principal | 映射成 ThingsBoard `SecurityUser` |
| 登录状态 | 建立示例应用 HTTP Session | 签发 ThingsBoard access token 和 refresh token |
| 账号与授权 | 示例不包含本地账号和角色生命周期 | 按 mapper 与客户端设置查找或创建平台用户 |

可以先用教程理解 OAuth2 Login 的通用部分，再读后文的配置、mapper 和 token 工厂，重点观察 ThingsBoard 在 Spring Security 回调之后增加了哪些平台逻辑。

## 二、先从配置入口看起

ThingsBoard 的 OAuth2 登录客户端配置保存在数据库中，而不是只从 `application.yml` 里的 `spring.security.oauth2.client.registration` 静态列表读取。管理界面上的客户端表单最终保存为 `OAuth2Client` 记录；运行时再把记录转换成 Spring Security 的 `ClientRegistration`。

管理员配置大致分为两步：

1. 创建 OAuth2 客户端，填写身份提供方的客户端 ID、密钥、授权端点、令牌端点、用户信息端点、scope 和用户映射方式。
2. 将客户端绑定到 Domain，并启用该 Domain 的 OAuth2 登录。登录页才能按当前访问域名展示对应的登录按钮。

常用管理接口如下。具体权限还会受控制器上的角色和资源校验约束。

| 接口 | 用途 |
| --- | --- |
| `POST /api/oauth2/client` | 创建或保存 OAuth2 客户端配置 |
| `GET /api/oauth2/client/infos` | 分页查询客户端信息 |
| `GET /api/oauth2/client/{id}` | 查询单个客户端 |
| `DELETE /api/oauth2/client/{id}` | 删除客户端 |
| `POST /api/noauth/oauth2Clients` | 登录页匿名查询当前域名可展示的登录入口 |
| `/api/oauth2/config/template` | 管理身份提供方配置模板，用来预填常见 provider 配置 |

登录页取得的公开信息只包含按钮所需的信息，例如名称、图标和授权 URL，不会把 client secret 返回给浏览器。这个 URL 通常形如 `/oauth2/authorization/{uuid}`：它是 ThingsBoard 自己的授权入口，不是 GitHub 的授权地址。

有三个名称需要区分：

- `clientId`：身份提供方分配给 ThingsBoard 应用的客户端 ID。
- `OAuth2Client` 的 UUID：ThingsBoard 数据库记录 ID，也作为 Spring Security 的 `registrationId`。
- `ClientRegistration`：Spring Security 在运行时使用的客户端对象，由数据库配置动态构造。

## 三、核心组件各自负责什么

下面的类图只画 OAuth2 登录的主干。数据库 DAO、管理界面和每个 provider 的具体字段都省略了，先掌握主干再深入细节会更容易。

```mermaid
classDiagram
    direction LR
    class ThingsboardSecurityConfiguration
    class OAuth2Controller
    class HybridClientRegistrationRepository
    class CustomOAuth2AuthorizationRequestResolver
    class HttpCookieOAuth2AuthorizationRequestRepository
    class Oauth2AuthenticationSuccessHandler
    class OAuth2ClientMapperProvider
    class OAuth2ClientMapper
    class JwtTokenFactory
    ThingsboardSecurityConfiguration --> CustomOAuth2AuthorizationRequestResolver : configures
    ThingsboardSecurityConfiguration --> HttpCookieOAuth2AuthorizationRequestRepository : configures
    ThingsboardSecurityConfiguration --> Oauth2AuthenticationSuccessHandler : configures
    OAuth2Controller --> HybridClientRegistrationRepository : reads client configs
    CustomOAuth2AuthorizationRequestResolver --> HybridClientRegistrationRepository : resolves registration
    Oauth2AuthenticationSuccessHandler --> OAuth2ClientMapperProvider : selects mapper
    OAuth2ClientMapperProvider --> OAuth2ClientMapper : returns mapper
    Oauth2AuthenticationSuccessHandler --> JwtTokenFactory : issues platform tokens
```

可以把它们分成四层：

1. **安全接入层**：`ThingsboardSecurityConfiguration` 把 OAuth2 Login 接入 Spring Security 过滤器链。
2. **授权请求层**：resolver 组装发往 provider 的授权请求；repository 保存请求，以便回调时找回原始请求状态。
3. **身份映射层**：success handler 选择 mapper，把外部 principal 转成 ThingsBoard 的 `SecurityUser`。
4. **平台令牌层**：`JwtTokenFactory` 根据本地用户签发平台 JWT。

Spring Security 负责通用 OAuth2 登录协议步骤，ThingsBoard 的自定义代码集中处理客户端配置、授权请求差异、用户映射和平台令牌交接。

## 四、从点击按钮到登录成功

先看一遍完整的成功路径。下面以“用户首次使用第三方账号登录，且客户端允许自动创建用户”为例；后文再分别拆解客户端发现、授权回调和用户映射规则。

```mermaid
sequenceDiagram
    actor User as 用户
    participant Page as ThingsBoard 登录页
    participant Controller as OAuth2Controller
    participant Security as Spring Security
    participant IdP as 外部身份提供方
    participant Platform as TB 成功处理器与 mapper
    participant Token as JwtTokenFactory

    User->>Page: 打开登录页
    Page->>Controller: POST /api/noauth/oauth2Clients
    Controller-->>Page: 返回当前域名可用的 provider
    User->>Page: 点击 provider 登录
    Page->>Security: GET /oauth2/authorization/{registrationId}
    Security->>Security: 解析客户端配置并创建授权请求
    Note over Security: 保存 state 和授权请求；按配置加入 nonce / PKCE
    Security-->>Page: 302 重定向到 provider
    Page->>IdP: 携带授权请求跳转
    IdP-->>Page: 回调授权码
    Page->>Security: 提交授权码回调
    Security->>Security: 恢复授权请求并校验 state
    Security->>IdP: 用授权码换取 provider token 和 principal
    IdP-->>Security: 返回 provider token 和 principal
    Security->>Platform: 传入 OAuth2AuthenticationToken
    Platform->>Platform: 选择 mapper，按 email 查找平台用户
    alt 已有用户且符合客户端 tenant 边界
        Platform->>Platform: 复用已有用户
    else 首次登录且允许创建
        Platform->>Platform: 解析或创建 tenant / customer 和用户
    end
    Platform->>Token: 创建平台 token pair
    Token-->>Platform: ThingsBoard access token 和 refresh token
    Platform-->>Page: 重定向回应用并携带平台令牌
```

### 1. 登录页查询可用 provider

登录页调用 `POST /api/noauth/oauth2Clients`。后端根据当前请求域名查询已启用并绑定到该 Domain 的客户端，再返回登录按钮所需的信息。移动端还会结合应用包名和平台筛选配置。

这一步决定“登录页显示哪些按钮”，不等于用户已经完成认证，也不负责验证授权回调。

### 2. resolver 创建授权请求

用户点击 `/oauth2/authorization/{registrationId}` 后，Spring Security 的授权重定向过滤器调用 `CustomOAuth2AuthorizationRequestResolver`。resolver 通过 `HybridClientRegistrationRepository` 根据 UUID 读取配置并构造 `ClientRegistration`，然后创建 OAuth2 授权码请求。

请求中包含 `state`，用于把回调和发起登录的请求关联起来。当 scope 包含 `openid` 时，代码还会添加 OIDC `nonce`；当客户端认证方式为 `NONE` 时，会添加 PKCE 参数。也就是说，OIDC 和 PKCE 是按条件加入的，不能假设每个 provider 请求都包含这两项。

### 3. 暂存请求，跳转到身份提供方

`HttpCookieOAuth2AuthorizationRequestRepository` 将授权请求序列化后放进 `oauth2_auth_request` cookie，默认有效期为 180 秒。回调到达时，Spring Security 可以恢复原始请求并检查对应状态。

`CookieUtils` 为该 cookie 设置了 `HttpOnly`、`Path=/` 和有效期，但此处没有显式设置 `Secure` 或 `SameSite`。部署时应检查 HTTPS、反向代理和浏览器 Cookie 策略；不能只凭这段源码认定生产环境已经配置好这些属性。

Web 登录还可以保存经过校验的 `prevUri`，让登录完成后返回原页面。resolver 会根据当前请求和客户端配置展开 redirect URI；反向代理、外部域名和回调路径配置都会影响最终地址。

### 4. Spring Security 处理 provider 回调

身份提供方授权成功后，浏览器被重定向到 ThingsBoard 的登录处理路径，并携带授权码。默认处理路径前缀来自 `security.oauth2.loginProcessingUrl`，默认值是 `/login/oauth2/code/`；动态回调 URI 通常还包含 registrationId。注册到身份提供方的回调地址必须与实际展开后的 redirect URI 对上。

Spring Security 的 OAuth2 登录过滤器恢复授权请求、校验状态、使用授权码换取 provider token，并取得 `OAuth2AuthenticationToken` 和外部 principal。到此为止，Spring Security 建立的是“外部身份认证结果”，还不是 ThingsBoard API 会话。

协议认证失败由 `Oauth2AuthenticationFailureHandler` 处理；若认证成功后 mapper 或用户创建失败，则 success handler 捕获异常、清理登录请求 cookie，并重定向到 Web 登录错误地址或移动端 callback 错误参数。

### 5. Mapper 将外部身份映射为本地用户

`Oauth2AuthenticationSuccessHandler` 取得 provider principal、外部 access token 和对应 `OAuth2Client`，再由 `OAuth2ClientMapperProvider` 按配置选择 mapper。源码中包含 BASIC、CUSTOM、GITHUB 和 APPLE 等 mapper。

| Mapper | 大致做法 |
| --- | --- |
| BASIC | 按客户端配置指定的 principal 属性读取邮箱等信息 |
| CUSTOM | 将 principal 序列化后 POST 到配置的自定义映射端点，由端点返回 `OAuth2User` |
| GITHUB | 使用 provider access token 查询邮箱列表，并选择标记为 primary 的邮箱 |
| APPLE | 邮箱取自 principal；可用 Apple 回调参数中的姓名补充 firstName / lastName |

这几个 mapper 有一些容易忽略的差异：

- <strong>GITHUB：</strong>源码读取了返回项的 `verified` 字段，但筛选条件只检查 `primary`，没有同时检查 `verified`。所以“email 必须已验证”是接入方应确认的信任前提，不是这个 mapper 明确执行的校验。
- <strong>APPLE：</strong>回调的 `user` 参数只用于补充姓名。若其中的 email 与 principal 中的 email 不同，代码记录警告并忽略回调 email，账号映射仍使用 principal 中配置的 email 属性。
- <strong>CUSTOM：</strong>请求体是 principal 的 JSON 序列化文本，期望响应可反序列化为 `OAuth2User`。配置可启用 Basic Authentication，也可通过 `sendToken` 把 provider access token 放在 `provider-access-token` 请求头中；发送前会调用 `SsrfProtectionValidator` 校验配置的 URL。因此该端点属于管理员控制的可信服务，不应配置为不受信任的任意地址。

共同基类负责将身份解析到 ThingsBoard 用户。用户不存在时是否创建、创建何种角色、归属哪个 tenant/customer，取决于客户端配置和 mapper 逻辑。不要把“使用 OAuth2 登录”直接理解为“必然自动注册账号”。

#### 用户与租户具体如何映射

可以把 mapper 输出看成一份待映射资料：`OAuth2User` 主要包含 email、姓名，以及可选的 `tenantId` / `tenantName`、`customerId` / `customerName`。BASIC、GITHUB、APPLE mapper 会从 provider principal 和客户端映射配置构造这些字段；CUSTOM mapper 则把 principal 发给管理员配置的映射端点，由端点返回 `OAuth2User`。之后共同基类 `getOrCreateSecurityUserFromOAuth2User()` 才负责匹配或创建平台用户。

实际顺序如下：

1. <strong>先按 email 查找已有用户。</strong> 查询使用系统 tenant 范围。若 OAuth2 客户端属于某个普通 tenant，只允许匹配该 tenant 下的用户；相同 email 若属于其他 tenant（包括系统管理员账号），登录会按“用户不存在”处理，不会跨 tenant 复用。系统 tenant 下注册的 OAuth2 客户端则可以按 email 查找平台范围内的用户。
2. <strong>没有匹配用户时检查创建开关。</strong> `allowUserCreation=false` 会抛出 `UsernameNotFoundException`，不会自动注册；为 `true` 才创建。已有用户不会因本次 provider 返回的姓名或租户字段而被更新或迁移。
3. <strong>决定新用户所属 tenant。</strong> 对普通 tenant 注册的客户端，用户始终归属该客户端自己的 tenant，mapper 返回的 `tenantId` / `tenantName` 不会覆盖它。对系统 tenant 注册的客户端，优先使用 mapper 返回的 `tenantId`；没有时按 `tenantName` 查找同名 tenant，不存在则创建。
4. <strong>决定 customer 和角色。</strong> mapper 提供 `customerId` 时将其用于新用户，保存时还会校验 customer 存在且属于目标 tenant；若校验失败，创建会失败。没有 ID、但提供 `customerName` 时，会在刚确定的 tenant 中按名称查找 customer，不存在则创建。没有 customer（既无 ID 也无名称）的用户赋予 `TENANT_ADMIN`；有 customer 的用户赋予 `CUSTOMER_USER`。因此，租户专属客户端如果没有映射 customer，新建用户会成为该 tenant 的管理员。
5. <strong>按配置激活新用户。</strong> `activateUser=true` 时，创建用户后会激活对应 credentials；此选项不会改变已有用户的状态。

BASIC / GITHUB / APPLE mapper 的 tenant 名称策略由 `tenantNameStrategy` 决定：

| 策略 | 该源码版本的结果 |
| --- | --- |
| `EMAIL` | 整个 email，例如 `alice@example.com` |
| `DOMAIN` | email 的 `@` 后部分，例如 `example.com` |
| `CUSTOM` | 用 principal attributes 展开 `tenantNamePattern`，格式如 `%{organization}` |

用同一位用户 `alice@example.com` 来对比这三种策略：

- `EMAIL`：系统 tenant 客户端会查找或创建名为 `alice@example.com` 的 tenant。
- `DOMAIN`：会查找或创建名为 `example.com` 的 tenant；同域名的用户因此可能落入同一个 tenant。
- `CUSTOM`：若 `tenantNamePattern` 是 `%{organization}-%{region}`，provider 属性为 `organization=Acme`、`region=west`，则 tenant 名称为 `Acme-west`。

这些名称策略只决定“系统 tenant 客户端如何从 mapper 结果得到 tenant 名称”，不是所有客户端的租户分配规则。下面几个场景可以进一步区分查找、创建与归属：

| 场景 | 结果 |
| --- | --- |
| 系统 tenant 客户端；新 email 为 `alice@example.com`；策略为 `DOMAIN`；客户名为 `Acme` | 查找或创建 `example.com` tenant，再查找或创建其中的 `Acme` customer，创建 `CUSTOMER_USER` |
| 系统 tenant 客户端；新 email 为 `alice@example.com`；策略为 `DOMAIN`；没有 customer 映射 | 查找或创建 `example.com` tenant，不关联 customer，创建 `TENANT_ADMIN` |
| 普通 tenant `North` 的客户端；新 email 为 `alice@other.com`；策略为 `DOMAIN`；客户名为 `Acme` | 用户仍归属 `North`，在 `North` 中查找或创建 `Acme` customer，创建 `CUSTOMER_USER`；不会因为邮箱域名变成 `other.com` 而另建 tenant |
| 普通 tenant `North` 的客户端；该 email 已属于另一个 tenant `South` | 登录按“用户不存在”拒绝；即使 `allowUserCreation=true`，也不会在 `North` 再创建一个同 email 用户 |
| 当前客户端 tenant 下已存在同 email 用户 | 直接使用已有用户；本次 provider 返回的新姓名、customer 或 tenant 映射不会更新或迁移这个用户 |
| 用户尚不存在且 `allowUserCreation=false` | 登录失败，不创建用户 |

需要留意一个源码与 API 描述不一致之处：此版本 `OAuth2BasicMapperConfig` 的 schema 注释称 `DOMAIN` 取 `@` 前的部分，但 `BasicMapperUtils.getTenantName()` 的实际实现取 `@` 后的域名。理解和验证运行行为时，应以文章固定的 commit 中的实现为准。

下面是一个示意性的 BASIC mapper 配置。假设身份提供方返回 `email`、`given_name`、`family_name` 和 `organization` 属性，并且该 OAuth2 客户端注册在系统 tenant 下：

```json
{
  "allowUserCreation": true,
  "activateUser": true,
  "type": "BASIC",
  "basic": {
    "emailAttributeKey": "email",
    "firstNameAttributeKey": "given_name",
    "lastNameAttributeKey": "family_name",
    "tenantNameStrategy": "DOMAIN",
    "customerNamePattern": "%{organization}"
  }
}
```

例如 provider 返回 `email=alice@example.com`、`organization=Acme` 时，新用户会被放入名称为 `example.com` 的 tenant，并关联该 tenant 下名为 `Acme` 的 customer；若 customer 尚不存在则会创建，用户角色为 `CUSTOMER_USER`。用户凭据也会按 `activateUser=true` 激活。这里的属性名只是例子，必须换成 provider principal 实际提供的 key；若客户端属于普通 tenant，tenant 归属仍由客户端决定，`tenantNameStrategy` 不会把用户移到其他 tenant。

这套逻辑也说明了 tenant 映射的关键边界：普通 tenant 客户端以客户端所属 tenant 为准，系统 tenant 客户端才会按外部映射结果解析 tenant。外部身份最终按 email 匹配，而不是按 provider 的稳定 subject；因此 provider 返回的 email 必须可靠且经过验证，不能把不可信的 email 属性直接当作跨 provider 的账号绑定凭据。

```mermaid
flowchart LR
    A[Mapper 提供 email 与 claims] --> B{已有匹配用户？}
    B -- 是 --> C{符合 tenant 边界？}
    C -- 是 --> R[复用用户]
    C -- 否 --> X[拒绝登录]
    B -- 否 --> D{允许自动创建？}
    D -- 否 --> X
    D -- 是 --> E[确定 tenant<br/>系统客户端：按映射<br/>租户客户端：用所属 tenant]
    E --> F{有 customer 映射？}
    F -- 是 --> G[校验或查找 / 创建 customer<br/>角色：CUSTOMER_USER]
    F -- 否 --> H[不关联 customer<br/>角色：TENANT_ADMIN]
    R --> I[创建 SecurityUser<br/>签发平台令牌]
    G --> I
    H --> I
```

### 6. 签发 ThingsBoard JWT 并重定向

找到或创建本地用户后，success handler 调用 `JwtTokenFactory.createTokenPair()` 签发 ThingsBoard access token 和 refresh token，再将用户带回 Web 页面或移动端。

注意，图中的 provider token 在 mapper 阶段用于身份映射；`JwtTokenFactory` 生成的才是 ThingsBoard 平台 token。源码当前通过重定向 URL 的 query 参数交接平台令牌。阅读或部署时应关注浏览器历史、代理访问日志和 referrer 等可能记录 URL 的位置；具体风险还取决于前端如何接收和清理参数，不能只凭后端这一处就判断整体部署是否存在漏洞。

## 五、读源码时建议按什么顺序

刚接触 Spring Security OAuth2，不建议一开始就从底层过滤器的 `attemptAuthentication()` 追起。可以按业务入口逐层往里看：

1. `ThingsboardSecurityConfiguration`：找 `.oauth2Login(...)`，看 Spring Security 接入了哪些自定义组件。
2. `OAuth2Controller`：看客户端如何保存，登录页如何查询可展示的 provider。
3. `HybridClientRegistrationRepository`：看数据库配置如何变成 Spring `ClientRegistration`。
4. `CustomOAuth2AuthorizationRequestResolver`：看授权请求 URI、state、nonce、PKCE 和 redirect URI 如何产生。
5. `HttpCookieOAuth2AuthorizationRequestRepository`：看授权请求如何跨越浏览器跳转保存到回调阶段。
6. `Oauth2AuthenticationSuccessHandler`：看 Spring 认证成功后如何进入 ThingsBoard 自己的用户体系。
7. 各个 `*OAuth2ClientMapper` 和 `JwtTokenFactory`：看身份字段如何匹配用户，以及平台令牌怎样签发。

调试时可以分别设置断点在 resolver、success handler 和 mapper 的 `getOrCreateUserByClientPrincipal()`。这样能把协议阶段和平台业务阶段分开观察：先确认 provider 回调得到什么 principal，再确认 mapper 如何选择本地用户，最后检查平台 token 是在哪里创建的。

## 六、初学者容易踩的几个坑

### 把 OAuth2 登录误认为授权服务器

本文的登录链路中，ThingsBoard 是 OAuth2 client，GitHub 等是身份提供方。它不是 OAuth2 authorization server，也没有在这条链路中给第三方应用颁发访问 ThingsBoard 的授权码。

### 把 clientId 和 registrationId 当成同一个值

clientId 由身份提供方分配；ThingsBoard 使用自己的客户端记录 UUID 作为 registrationId。登录链接里的 UUID 是 ThingsBoard 的配置标识，不是 GitHub clientId。

### 认为每个 provider 都是 OIDC

OAuth2 是授权框架，OIDC 在其上增加身份层。ThingsBoard 只在包含 `openid` scope 的场景加入 OIDC nonce；具体 provider 是否走 OIDC，要看客户端配置和 provider 能力。

### 认为外部用户信息会自动变成平台用户

mapper 控制字段提取、账号匹配和用户创建策略。理解某种 provider 的真实行为时，要继续读对应 mapper，而不能只看 OAuth2 成功 handler。

### 把回调路径写死

配置里的 `loginProcessingUrl` 是处理入口设置；实际发给 provider 的 redirect URI 由客户端 redirect 模板、registrationId、resolver 展开逻辑及外部请求信息共同决定。排查 `redirect_uri_mismatch` 时，应以运行时发出的完整 URI 和 provider 后台登记值逐字符对比。

## 七、核心源码位置

| 职责 | 源码位置 |
| --- | --- |
| 接入 Spring Security OAuth2 Login | `application/.../config/ThingsboardSecurityConfiguration.java` |
| 客户端管理与公开登录入口 | `application/.../controller/OAuth2Controller.java` |
| 生成 OAuth2 授权请求 | `application/.../config/CustomOAuth2AuthorizationRequestResolver.java` |
| 动态加载客户端注册信息 | `dao/.../oauth2/HybridClientRegistrationRepository.java` |
| 暂存授权请求 cookie | `application/.../service/security/auth/oauth2/HttpCookieOAuth2AuthorizationRequestRepository.java` |
| 登录成功和失败处理 | `application/.../service/security/auth/oauth2/Oauth2AuthenticationSuccessHandler.java`、`Oauth2AuthenticationFailureHandler.java` |
| mapper 选择与身份映射 | `application/.../service/security/auth/oauth2/` 下的 `OAuth2ClientMapper` 和各 provider mapper |
| 签发平台 JWT | `application/.../service/security/model/token/JwtTokenFactory.java` |

读完这条主链路后，可以再分别深入每个 mapper、客户端配置表和前端接收 token 的页面。最重要的是始终区分三个阶段：<strong>外部协议认证、本地用户映射、ThingsBoard 平台令牌签发</strong>。这也是理解 ThingsBoard OAuth2 登录实现的关键。

拿到 ThingsBoard 自己签发的 JWT 后，下一次 API 请求怎么识别用户，又在哪里检查资源权限？可以接着看 [ThingsBoard 认证与授权机制](/posts/thingsboard-authentication-authorization)。
