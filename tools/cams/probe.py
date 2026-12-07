import subprocess, sys, os
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
p = subprocess.run(['node', 'tools/cams/apitest/run.mjs', out], capture_output=True, text=True, timeout=120)
open(f'{out}/log.txt', 'w').write(p.stdout + '\n' + p.stderr); print(p.stdout, p.stderr)
