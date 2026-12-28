#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <windows.h>
#include <sddl.h>
#else
#include <fcntl.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/un.h>
#include <unistd.h>
#endif

/** Same framing as Chrome native messaging: 32-bit little-endian length, then UTF-8 JSON. */
#define MAX_MSG (8u * 1024u * 1024u)
/** Chrome closes the port when the host sends more than 1 MiB, so cap below it. */
#define MAX_RESPONSE (1024u * 1024u - 4096u)

/**
 * `queue` tells the extension this host keeps a `capture.queue` save while Pond is closed.
 * An older host answers without it, and the extension asks you to open Pond instead.
 */
static const char *offline_json =
    "{\"ok\":false,\"error\":\"offline\",\"queue\":true}";
static const char *queued_json = "{\"ok\":true,\"data\":{\"queued\":true}}";
static const char *queue_type = "capture.queue";
static const char *too_large_json = "{\"ok\":false,\"error\":\"too_large\"}";

static int read_full(
#ifdef _WIN32
    HANDLE fd,
#else
    int fd,
#endif
    void *buf, size_t n) {
  unsigned char *p = buf;
  size_t got = 0;
  while (got < n) {
#ifdef _WIN32
    DWORD chunk = 0;
    DWORD remaining = (DWORD)(n - got);
    if (!ReadFile(fd, p + got, remaining, &chunk, NULL) || chunk == 0) return -1;
    got += (size_t)chunk;
#else
    ssize_t r = read(fd, p + got, n - got);
    if (r == 0) return -1;
    if (r < 0) {
      if (errno == EINTR) continue;
      return -1;
    }
    got += (size_t)r;
#endif
  }
  return 0;
}

static int write_full(
#ifdef _WIN32
    HANDLE fd,
#else
    int fd,
#endif
    const void *buf, size_t n) {
  const unsigned char *p = buf;
  size_t put = 0;
  while (put < n) {
#ifdef _WIN32
    DWORD chunk = 0;
    DWORD remaining = (DWORD)(n - put);
    if (!WriteFile(fd, p + put, remaining, &chunk, NULL) || chunk == 0) return -1;
    put += (size_t)chunk;
#else
    ssize_t w = write(fd, p + put, n - put);
    if (w < 0) {
      if (errno == EINTR) continue;
      return -1;
    }
    put += (size_t)w;
#endif
  }
  return 0;
}

#ifdef _WIN32
static int current_user_pipe_path(char *pipe_path, size_t capacity) {
  HANDLE token = NULL;
  DWORD size = 0;
  TOKEN_USER *user = NULL;
  LPSTR sid = NULL;
  int result = -1;

  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) return -1;
  (void)GetTokenInformation(token, TokenUser, NULL, 0, &size);
  if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || size == 0) goto done;
  user = malloc(size);
  if (!user) goto done;
  if (!GetTokenInformation(token, TokenUser, user, size, &size)) goto done;
  if (!ConvertSidToStringSidA(user->User.Sid, &sid)) goto done;

  int n = snprintf(
      pipe_path,
      capacity,
      "\\\\.\\pipe\\pond-native-host-%s",
      sid);
  if (n >= 0 && (size_t)n < capacity) result = 0;

done:
  if (sid) LocalFree(sid);
  free(user);
  if (token) CloseHandle(token);
  return result;
}

static HANDLE connect_to_pond(void) {
  char pipe_path[256];
  if (current_user_pipe_path(pipe_path, sizeof pipe_path) != 0) {
    return INVALID_HANDLE_VALUE;
  }
  for (int attempt = 0; attempt < 2; attempt++) {
    HANDLE pipe = CreateFileA(
        pipe_path,
        GENERIC_READ | GENERIC_WRITE,
        0,
        NULL,
        OPEN_EXISTING,
        0,
        NULL);
    if (pipe != INVALID_HANDLE_VALUE) return pipe;
    if (GetLastError() != ERROR_PIPE_BUSY || !WaitNamedPipeA(pipe_path, 2000)) {
      break;
    }
  }
  return INVALID_HANDLE_VALUE;
}
#endif

#ifndef _WIN32
/**
 * Mirrors `linuxNativeSocketPath` in src/main/native/paths.ts. The browser,
 * not Pond, starts this host, so both sides resolve the location themselves.
 */
static int default_socket_path(char *path, size_t capacity) {
#if defined(__APPLE__)
  const char *home = getenv("HOME");
  if (!home || !home[0]) return -1;
  int n = snprintf(
      path,
      capacity,
      "%s/Library/Application Support/Pond/native.sock",
      home);
#else
  const char *runtime = getenv("XDG_RUNTIME_DIR");
  const char *config = getenv("XDG_CONFIG_HOME");
  const char *home = getenv("HOME");
  int n;
  if (runtime && runtime[0] == '/') {
    n = snprintf(path, capacity, "%s/pond/native.sock", runtime);
  } else if (config && config[0] == '/') {
    n = snprintf(path, capacity, "%s/pond/native.sock", config);
  } else if (home && home[0]) {
    n = snprintf(path, capacity, "%s/.config/pond/native.sock", home);
  } else {
    return -1;
  }
#endif
  return n >= 0 && (size_t)n < capacity ? 0 : -1;
}
#endif

static int write_reply(const void *body, uint32_t len) {
  if (fwrite(&len, 4, 1, stdout) != 1) return -1;
  if (fwrite(body, 1, len, stdout) != len) return -1;
  return fflush(stdout) == 0 ? 0 : -1;
}

static void reply_json(const char *json) {
  (void)write_reply(json, (uint32_t)strlen(json));
}

static void reply_offline(void) {
  reply_json(offline_json);
}

static size_t skip_space(const unsigned char *s, size_t n, size_t i) {
  while (i < n && (s[i] == ' ' || s[i] == '\t' || s[i] == '\n' || s[i] == '\r')) i++;
  return i;
}

/** `i` is on the opening quote. Returns the index after the closing one, or 0 when the string never ends. */
static size_t skip_string(const unsigned char *s, size_t n, size_t i) {
  for (i++; i < n; i++) {
    if (s[i] == '\\') {
      i++;
    } else if (s[i] == '"') {
      return i + 1;
    }
  }
  return 0;
}

/** Skips one JSON value. Returns the index after it, or 0 when it never ends. */
static size_t skip_value(const unsigned char *s, size_t n, size_t i) {
  if (i >= n) return 0;
  if (s[i] == '"') return skip_string(s, n, i);
  if (s[i] == '{' || s[i] == '[') {
    size_t depth = 0;
    while (i < n) {
      if (s[i] == '"') {
        i = skip_string(s, n, i);
        if (i == 0) return 0;
        continue;
      }
      if (s[i] == '{' || s[i] == '[') depth++;
      if (s[i] == '}' || s[i] == ']') {
        depth--;
        if (depth == 0) return i + 1;
      }
      i++;
    }
    return 0;
  }
  while (i < n && s[i] != ',' && s[i] != '}') i++;
  return i;
}

/**
 * Whether the request's own `type` is `capture.queue`, the one request this host keeps
 * while Pond is closed. Only the top level is read, so a draft that holds that text
 * doesn't count. Pond checks the whole request against its contract when it takes the file.
 */
static int is_queue_request(const unsigned char *s, size_t n) {
  size_t i = skip_space(s, n, 0);
  if (i >= n || s[i] != '{') return 0;
  i++;
  for (;;) {
    i = skip_space(s, n, i);
    if (i >= n || s[i] != '"') return 0;
    size_t key = i + 1;
    size_t after = skip_string(s, n, i);
    if (after == 0) return 0;
    size_t key_len = after - 1 - key;
    i = skip_space(s, n, after);
    if (i >= n || s[i] != ':') return 0;
    i = skip_space(s, n, i + 1);
    if (key_len == 4 && memcmp(s + key, "type", 4) == 0) {
      size_t want = strlen(queue_type);
      return i + want + 2 <= n && s[i] == '"' &&
             memcmp(s + i + 1, queue_type, want) == 0 && s[i + 1 + want] == '"';
    }
    i = skip_value(s, n, i);
    if (i == 0) return 0;
    i = skip_space(s, n, i);
    if (i >= n || s[i] != ',') return 0;
    i++;
  }
}

/**
 * Mirrors `queuedSavesPath` in src/main/native/paths.ts. `parent` is Pond's own folder,
 * which Windows makes first when Pond has never run.
 */
static int queued_saves_dir(char *parent, char *dir, size_t capacity) {
  int n;
#ifdef _WIN32
  const char *data = getenv("APPDATA");
  if (!data || !data[0]) return -1;
  n = snprintf(parent, capacity, "%s\\Pond", data);
  if (n < 0 || (size_t)n >= capacity) return -1;
  n = snprintf(dir, capacity, "%s\\queued-saves", parent);
#elif defined(__APPLE__)
  const char *home = getenv("HOME");
  if (!home || !home[0]) return -1;
  n = snprintf(parent, capacity, "%s/Library/Application Support/Pond", home);
  if (n < 0 || (size_t)n >= capacity) return -1;
  n = snprintf(dir, capacity, "%s/queued-saves", parent);
#else
  /** Not the runtime directory that holds the socket: it is emptied at sign-out. */
  const char *config = getenv("XDG_CONFIG_HOME");
  const char *home = getenv("HOME");
  if (config && config[0] == '/') {
    n = snprintf(parent, capacity, "%s/pond", config);
  } else if (home && home[0]) {
    n = snprintf(parent, capacity, "%s/.config/pond", home);
  } else {
    return -1;
  }
  if (n < 0 || (size_t)n >= capacity) return -1;
  n = snprintf(dir, capacity, "%s/queued-saves", parent);
#endif
  return n >= 0 && (size_t)n < capacity ? 0 : -1;
}

#ifndef _WIN32
/** Makes `path` and any folder above it that is missing, each for this user only. */
static void make_folders(char *path) {
  for (char *p = path + 1; *p; p++) {
    if (*p != '/') continue;
    *p = '\0';
    (void)mkdir(path, 0700);
    *p = '/';
  }
  (void)mkdir(path, 0700);
}
#endif

/**
 * Keeps the request as `<arrival ms>-<pid>.json` for Pond to take when it opens. The file
 * is written under a dot name and renamed, so Pond never reads half of one.
 */
static int queue_request(const unsigned char *req, uint32_t len) {
  char parent[1024];
  char dir[1024];
  char tmp[1200];
  char path[1200];
  if (queued_saves_dir(parent, dir, sizeof dir) != 0) return -1;
#ifdef _WIN32
  FILETIME now;
  GetSystemTimeAsFileTime(&now);
  unsigned long long ticks =
      ((unsigned long long)now.dwHighDateTime << 32) | now.dwLowDateTime;
  /** FILETIME counts 100 ns from 1601; Pond only needs the names to sort by arrival. */
  unsigned long long ms = ticks / 10000ULL - 11644473600000ULL;
  unsigned long pid = (unsigned long)GetCurrentProcessId();
  (void)CreateDirectoryA(parent, NULL);
  (void)CreateDirectoryA(dir, NULL);
  if (snprintf(tmp, sizeof tmp, "%s\\.%013llu-%lu.tmp", dir, ms, pid) < 0) return -1;
  if (snprintf(path, sizeof path, "%s\\%013llu-%lu.json", dir, ms, pid) < 0) return -1;
  HANDLE file = CreateFileA(
      tmp, GENERIC_WRITE, 0, NULL, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, NULL);
  if (file == INVALID_HANDLE_VALUE) return -1;
  int ok = write_full(file, req, len) == 0 && FlushFileBuffers(file);
  CloseHandle(file);
  if (!ok || !MoveFileExA(tmp, path, 0)) {
    (void)DeleteFileA(tmp);
    return -1;
  }
  return 0;
#else
  struct timeval now;
  if (gettimeofday(&now, NULL) != 0) return -1;
  unsigned long long ms =
      (unsigned long long)now.tv_sec * 1000ULL + (unsigned long long)now.tv_usec / 1000ULL;
  long pid = (long)getpid();
  make_folders(dir);
  if (snprintf(tmp, sizeof tmp, "%s/.%013llu-%ld.tmp", dir, ms, pid) < 0) return -1;
  if (snprintf(path, sizeof path, "%s/%013llu-%ld.json", dir, ms, pid) < 0) return -1;
  int file = open(tmp, O_WRONLY | O_CREAT | O_EXCL, 0600);
  if (file < 0) return -1;
  int ok = write_full(file, req, len) == 0 && fsync(file) == 0;
  if (close(file) != 0) ok = 0;
  if (!ok || rename(tmp, path) != 0) {
    (void)unlink(tmp);
    return -1;
  }
  return 0;
#endif
}

/** Pond isn't listening: keep a save for later, and say `offline` to everything else. */
static void reply_closed(const unsigned char *req, uint32_t len) {
  if (is_queue_request(req, len) && queue_request(req, len) == 0) {
    reply_json(queued_json);
    return;
  }
  reply_offline();
}

/** Discards an oversize request so the browser's write does not fail mid-message. */
static void drain_stdin(uint32_t n) {
  unsigned char scratch[4096];
  while (n > 0) {
    size_t want = n < sizeof scratch ? n : sizeof scratch;
    size_t got = fread(scratch, 1, want, stdin);
    if (got == 0) return;
    n -= (uint32_t)got;
  }
}

int main(void) {
#ifdef _WIN32
  (void)_setmode(_fileno(stdin), _O_BINARY);
  (void)_setmode(_fileno(stdout), _O_BINARY);
#else
  char sock_path[512];
  if (default_socket_path(sock_path, sizeof sock_path) != 0) {
    fprintf(stderr, "pond-native-host: cannot resolve the socket path\n");
    reply_offline();
    return 0;
  }
#endif

  uint32_t req_len = 0;
  if (fread(&req_len, 4, 1, stdin) != 1) {
    return 0;
  }
  if (req_len == 0 || req_len > MAX_MSG) {
    fprintf(stderr, "pond-native-host: request too large (%u)\n", req_len);
    reply_json(too_large_json);
    drain_stdin(req_len);
    return 0;
  }

  unsigned char *req = malloc(req_len);
  if (!req) {
    reply_offline();
    return 0;
  }
  if (fread(req, 1, req_len, stdin) != req_len) {
    free(req);
    reply_offline();
    return 0;
  }

#ifdef _WIN32
  HANDLE fd = connect_to_pond();
  if (fd == INVALID_HANDLE_VALUE) {
#else
  int fd = socket(AF_UNIX, SOCK_STREAM, 0);
  if (fd < 0) {
#endif
    reply_closed(req, req_len);
    free(req);
    return 0;
  }

#ifndef _WIN32
  if (strlen(sock_path) >= sizeof(((struct sockaddr_un *)0)->sun_path)) {
    close(fd);
    reply_closed(req, req_len);
    free(req);
    return 0;
  }

  struct sockaddr_un addr;
  memset(&addr, 0, sizeof addr);
  addr.sun_family = AF_UNIX;
  strncpy(addr.sun_path, sock_path, sizeof addr.sun_path - 1);

  if (connect(fd, (struct sockaddr *)&addr, sizeof addr) != 0) {
    close(fd);
    reply_closed(req, req_len);
    free(req);
    return 0;
  }
#endif

  if (write_full(fd, &req_len, 4) != 0 || write_full(fd, req, req_len) != 0) {
#ifdef _WIN32
    CloseHandle(fd);
#else
    close(fd);
#endif
    free(req);
    reply_offline();
    return 0;
  }
  free(req);

  uint32_t res_len = 0;
  if (read_full(fd, &res_len, 4) != 0 || res_len == 0 || res_len > MAX_MSG) {
#ifdef _WIN32
    CloseHandle(fd);
#else
    close(fd);
#endif
    reply_offline();
    return 0;
  }
  if (res_len > MAX_RESPONSE) {
#ifdef _WIN32
    CloseHandle(fd);
#else
    close(fd);
#endif
    reply_json(too_large_json);
    return 0;
  }

  unsigned char *res = malloc(res_len);
  if (!res) {
#ifdef _WIN32
    CloseHandle(fd);
#else
    close(fd);
#endif
    reply_offline();
    return 0;
  }
  if (read_full(fd, res, res_len) != 0) {
    free(res);
#ifdef _WIN32
    CloseHandle(fd);
#else
    close(fd);
#endif
    reply_offline();
    return 0;
  }
#ifdef _WIN32
  CloseHandle(fd);
#else
  close(fd);
#endif

  int written = write_reply(res, res_len);
  free(res);
  if (written != 0) {
    fprintf(stderr, "pond-native-host: failed to write response\n");
    return 1;
  }
  return 0;
}
