import libtorrent as lt, time, json, os, sys
save = os.environ.get('LEAK_STAGING_DIR', '/work')
torrent_path = os.path.join(save, 'collection1.torrent')
status_path = os.path.join(save, 'download-status.json')
h = lt.torrent_info(torrent_path)
ses = lt.session({'listen_interfaces': '0.0.0.0:6881', 'enable_dht': True, 'enable_lsd': True, 'enable_upnp': True, 'enable_natpmp': True, 'dht_bootstrap_nodes': 'router.bittorrent.com:6881,dht.transmissionbt.com:6881,router.utorrent.com:6881', 'alert_queue_size': 10000})
params = lt.add_torrent_params()
params.ti = h
params.save_path = save
try:
    params.storage_mode = lt.storage_mode_t.storage_mode_sparse
except Exception:
    pass
th = ses.add_torrent(params)
fs = h.files()
n = fs.num_files()
order = sorted(range(n), key=lambda i: fs.file_size(i))
for rank, i in enumerate(order):
    th.file_priority(i, 7 if rank < 3 else (5 if rank < 10 else 4))
def write_status(obj):
    tmp = status_path + '.tmp'
    with open(tmp, 'w') as f:
        f.write(json.dumps(obj))
    os.replace(tmp, status_path)
while True:
    s = th.status()
    write_status({'ts': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'state': str(s.state), 'progress': s.progress, 'downloaded': int(s.total_download), 'rate_Bps': int(s.download_rate), 'peers': int(s.num_peers), 'seeds': int(s.num_seeds)})
    if s.progress >= 1.0:
        write_status({'ts': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'state': 'complete', 'progress': 1.0, 'downloaded': int(s.total_download), 'rate_Bps': 0, 'peers': int(s.num_peers), 'seeds': int(s.num_seeds)})
        print('COMPLETE', flush=True)
        break
    try:
        for a in ses.pop_alerts():
            t = str(a.category())
            if 'error' in t or 'error' in str(type(a)).lower():
                print('ALERT', a.category(), a.message(), flush=True)
    except Exception:
        pass
    time.sleep(15)

