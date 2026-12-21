# Running moo-mcp with Supervisor

On Ubuntu, Supervisor can keep the shared HTTP server running and restart it after a crash. Install Supervisor first if needed: `sudo apt-get install supervisor`.

## Prepare the checkout

Complete the [README setup](../README.md#quick-start), including dependencies, MOO credentials and your tool profile. In the checkout's `.env`, configure a loopback HTTP listener:

```ini
mcp-mode=http_shared
mcp-http-host=127.0.0.1
mcp-http-port=1337
```

Use the same port in your MCP client or tunnel configuration. The port is configurable; 1337 is an example.

From the checkout root, create a local copy of the generic Supervisor template:

```sh
mkdir -p logs
test -e moo-mcp.local.conf || cp moo-mcp.conf moo-mcp.local.conf
command -v node
```

Edit `moo-mcp.local.conf` before installing it. Set **all** of these values for your machine:

```ini
command=/absolute/path/to/node src/index.js
directory=/absolute/path/to/moo-mcp
user=YOUR_USERNAME
stdout_logfile=/absolute/path/to/moo-mcp/logs/supervisor-moo-mcp.out.log
stderr_logfile=/absolute/path/to/moo-mcp/logs/supervisor-moo-mcp.err.log
```

Use the absolute Node executable reported by `command -v node`. With nvm, this is usually a versioned path under your home directory; Supervisor does not load your interactive shell or nvm initialization. Update this path if you remove that Node version.

The working directory must contain `src/index.js`, `node_modules` and `.env`. Both log directories must already exist, and the selected user must be able to read the checkout and `.env` and write application logs. Keep the template's restart, stop and log-rotation settings.

The local file is Git-ignored. Keep machine-specific paths out of the tracked `moo-mcp.conf` template.

## Install a separate configuration

Back up any existing configuration outside `conf.d`, where Supervisor will not load it as a second program definition:

```sh
if sudo test -e /etc/supervisor/conf.d/moo-mcp.conf; then
  sudo cp -L /etc/supervisor/conf.d/moo-mcp.conf \
    "/etc/supervisor/moo-mcp.conf.backup.$(date +%Y%m%d%H%M%S)"
fi
if sudo test -L /etc/supervisor/conf.d/moo-mcp.conf; then
  sudo unlink /etc/supervisor/conf.d/moo-mcp.conf
fi
sudo install -m 0644 moo-mcp.local.conf /etc/supervisor/conf.d/moo-mcp.conf
```

Install a regular file rather than symlinking to the tracked template. A checkout or reset could otherwise replace the live configuration with generic paths. A nonexistent log directory can prevent **Supervisor itself** from starting, affecting every program it manages.

If Supervisor is running, load the new configuration:

```sh
sudo supervisorctl reread
sudo supervisorctl update
```

If Supervisor is stopped or failing to start, fix the configuration first, then start it:

```sh
sudo systemctl restart supervisor
```

Verify `sudo systemctl is-enabled supervisor` reports `enabled` if it should start at boot. Enable it with `sudo systemctl enable supervisor` if necessary.

## Verify and maintain

After the template's five-second startup interval, check:

```sh
sudo supervisorctl status moo-mcp
```

Expect `RUNNING`. Connect an MCP client to `http://127.0.0.1:1337/mcp` (or your configured port), list tools, then make a harmless call such as `run_moo_command` with `{"command":"look"}`. Verify the external connector too if you use a tunnel.

Restart after application code, dependencies, `.env` or tool-profile changes:

```sh
sudo supervisorctl restart moo-mcp
```

After Supervisor configuration changes, reinstall the edited local file, then use `reread` and `update`. To stop only this program, use `sudo supervisorctl stop moo-mcp`.

If startup fails, inspect:

```sh
sudo journalctl -u supervisor -n 50 --no-pager
tail -n 50 logs/supervisor-moo-mcp.err.log
```

Application diagnostics are in `logs/mcp.log`. Check missing directories, the absolute Node executable, file access and whether another process already owns the HTTP port. A running tunnel cannot reach MCP while the backend is stopped.
