# Start a command inside a Landlock fence (ADR-0091): it and everything it starts can touch only the paths and TCP
# ports the spec names. The kernel holds this, so no disguise of a command gets around it. Any failure means the
# command is not run. Usage: python3 -I fence.py <spec json> -- <file> [args...]
import ctypes, json, os, stat, sys, tempfile

CREATE, ADD, RESTRICT = 444, 445, 446
EXECUTE, WRITE_FILE, READ_FILE, READ_DIR = 1, 2, 4, 8
ALL_FS = (1 << 15) - 1  # everything Landlock handles up to ABI 3
TRUNCATE = 1 << 14
MAKE_SYM = 1 << 12
ON_A_FILE = EXECUTE | WRITE_FILE | READ_FILE | TRUNCATE
BIND_TCP, CONNECT_TCP = 1, 2
PATH_RULE, PORT_RULE = 1, 2


class Ruleset(ctypes.Structure):
    _fields_ = [("fs", ctypes.c_uint64), ("net", ctypes.c_uint64)]


class PathRule(ctypes.Structure):
    _pack_ = 1
    _fields_ = [("allowed", ctypes.c_uint64), ("fd", ctypes.c_int32)]


class PortRule(ctypes.Structure):
    _fields_ = [("allowed", ctypes.c_uint64), ("port", ctypes.c_uint64)]


def fail(why):
    sys.stderr.write("fence: %s; not run\n" % why)
    sys.exit(126)


def main():
    if len(sys.argv) < 4 or sys.argv[2] != "--":
        fail("bad arguments")
    spec = json.loads(sys.argv[1])
    command = sys.argv[3:]
    libc = ctypes.CDLL(None, use_errno=True)
    libc.syscall.restype = ctypes.c_long
    n = ctypes.c_long

    if libc.syscall(n(CREATE), None, n(0), n(1)) < 4:
        fail("this kernel's Landlock cannot fence files and the network")
    # Both connecting and listening are fenced: a process that could listen on any port could stand in for IMPEX's
    # own API or its Chrome before they start.
    attr = Ruleset(ALL_FS, CONNECT_TCP | BIND_TCP)
    ruleset = libc.syscall(n(CREATE), ctypes.byref(attr), n(ctypes.sizeof(attr)), n(0))
    if ruleset < 0:
        fail("no ruleset")

    def allow(path, access):
        try:
            fd = os.open(path, os.O_PATH | os.O_CLOEXEC)
        except FileNotFoundError:
            return
        if not stat.S_ISDIR(os.fstat(fd).st_mode):
            access &= ON_A_FILE
        if access:
            rule = PathRule(access, fd)
            if libc.syscall(n(ADD), n(ruleset), n(PATH_RULE), ctypes.byref(rule), n(0)) != 0:
                fail("could not allow %s (errno %d)" % (path, ctypes.get_errno()))
        os.close(fd)

    for p in spec["list"]:
        allow(p, READ_DIR)
    for p in spec["read"]:
        allow(p, EXECUTE | READ_FILE | READ_DIR)
    for p in spec["write"]:
        allow(p, ALL_FS & ~MAKE_SYM if p in spec["nolinks"] else ALL_FS)
    for p in ("/dev/null", "/dev/zero", "/dev/tty"):
        allow(p, READ_FILE | WRITE_FILE | TRUNCATE)
    ports = {}
    for key, right in (("ports", CONNECT_TCP), ("bind", BIND_TCP)):
        for first, last in spec[key]:
            for port in range(first, last + 1):
                ports[port] = ports.get(port, 0) | right
    for port, right in sorted(ports.items()):
        rule = PortRule(right, port)
        if libc.syscall(n(ADD), n(ruleset), n(PORT_RULE), ctypes.byref(rule), n(0)) != 0:
            fail("could not allow port %d" % port)

    if libc.prctl(38, 1, 0, 0, 0) != 0:  # no new privileges, which restricting needs
        fail("no_new_privs refused")
    if libc.syscall(n(RESTRICT), n(ruleset), n(0)) != 0:
        fail("restrict refused (errno %d)" % ctypes.get_errno())
    os.close(ruleset)
    # npm and git work in the workspace without making links.
    git = os.environ.get("GIT_CONFIG_COUNT", "0")
    git = git if git.isdigit() else "0"  # added to IMPEX's own settings: they keep git from pushing to IMPEX's repository (E-2091)
    os.environ.update({"GIT_CONFIG_COUNT": str(int(git) + 1), "GIT_CONFIG_KEY_" + git: "core.symlinks", "GIT_CONFIG_VALUE_" + git: "false"})
    os.environ.update(npm_config_bin_links="false",
                      npm_config_update_notifier="false",
                      GIT_CONFIG_GLOBAL="/dev/null")  # git stops altogether when it may not open ~/.gitconfig, which is shut like the rest of the home folder
    # npm's own folder (~/.npm) is shut, so its cache and logs go to a temporary folder of this user's own: used only
    # when it is a real folder that this user owns and no other account can read or write. If another account planted
    # that name, or it is unsafe, a fresh private folder is used instead, so npm still works and stays private.
    cache = npm_cache()
    if cache:
        os.environ["npm_config_cache"] = cache
    # The fence proxy (IMPEX_FENCE_PROXY): the only way out the ports above leave, so the process is pointed at it;
    # null means no way out, and no proxy setting is left to try.
    if "proxy" in spec:
        for key in ("HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"):
            if spec["proxy"]:
                os.environ[key] = spec["proxy"]
            else:
                os.environ.pop(key, None)
    try:
        os.execvp(command[0], command)
    except OSError as e:
        fail("cannot start %s: %s" % (command[0], e.strerror))



def npm_cache():
    """A private folder for npm's cache and logs: /tmp/impex-npm-cache-<uid>, else the first safe of a few fixed
    alternates (so a planted name costs one cache, not a new folder per command), else a fresh private one."""
    uid = os.getuid()
    # IMPEX_NPM_CACHE moves it (tests use their own folder, so they never touch the account's real cache); the same
    # checks apply wherever it points.
    cache = os.environ.get("IMPEX_NPM_CACHE") or "/tmp/impex-npm-cache-%d" % uid
    for candidate in [cache] + ["%s-%d" % (cache, i) for i in range(2, 6)]:
        try:
            os.mkdir(candidate, 0o700)
        except OSError:
            pass
        try:
            st = os.lstat(candidate)
            if stat.S_ISDIR(st.st_mode) and st.st_uid == uid and not st.st_mode & 0o077:
                if st.st_mode & 0o700 != 0o700:  # its own folder, but npm could not write in it
                    os.chmod(candidate, 0o700)
                return candidate
        except OSError:
            pass
    try:
        return tempfile.mkdtemp(prefix=os.path.basename(cache) + "-", dir=os.path.dirname(cache) or "/tmp")
    except OSError:
        return None


main()
