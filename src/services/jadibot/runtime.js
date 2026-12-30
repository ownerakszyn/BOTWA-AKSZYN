/** Runtime jadibot yang dipakai bersama plugin, webhook, dan panel admin. */
let runtime = null;

export function setJadibotRuntime(next) {
  runtime = next;
  return runtime;
}

export function getJadibotRuntime() {
  return runtime;
}

export function resetJadibotRuntime() {
  runtime = null;
}
