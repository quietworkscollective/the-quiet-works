export function codexRoomBakeReady(baked: string | undefined, development: boolean, search: string): boolean {
  return baked === 'codex-room' || (development && new URLSearchParams(search).get('bake') === 'off');
}
