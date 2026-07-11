# LiveTa 首次登录帮助

> 适用于首次部署、重置密码或公网访问场景。

## 默认登录凭据

首次打开 LiveTa 管理界面时，请使用系统默认管理员账号：

- **账号**：`admin`
- **密码**：`admin`

登录成功后即可进入个人控制台。

## 如何修改默认密码

登录凭据保存在项目根目录的 `config.yaml` 中，按以下步骤修改：

1. 打开项目根目录下的 `config.yaml`。
2. 找到 `auth.ui_auth` 节点：

```yaml
auth:
  ui_auth:
    enabled: true
    username: admin
    password: admin
```

3. 将 `username` 和 `password` 改为你想要的新值。
4. 保存文件并重启后端服务，新密码立即生效。

## 安全提示

如果该界面部署在公网，请在首次登录后立即修改默认密码，避免使用 `admin/admin` 等弱口令。

## 忘记密码怎么办

如果你忘记了修改后的密码，可以通过服务器直接编辑 `config.yaml` 中的 `auth.ui_auth.password` 字段重置。若无法访问服务器，请联系部署人员协助。
