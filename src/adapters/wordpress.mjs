// 워드프레스 — 브라우저를 열지 않는다. 서버가 대신 올린다(공식 API · 비밀번호는 서버에만 봉인).
//   런너가 하는 일: POST /api/v1/pc/publish {channelKey:'wordpress', postId} 한 번.
export const CHANNEL = 'wordpress';
export const MODE = 'server-delegate';

export async function publishWordpress({api, job}) {
  if (!job || job.channelKey !== CHANNEL) throw new Error('워드프레스 job 이 아니에요.');
  if (!api || typeof api.publish !== 'function') throw new Error('서버 연결이 없어요.');
  const r = await api.publish({channelKey: CHANNEL, postId: String(job.postId)});
  return {
    url: r && r.url ? String(r.url) : null,
    postId: r && r.postId ? String(r.postId) : String(job.postId),
    wpPostId: r && r.wpPostId != null ? r.wpPostId : null,
    status: r && r.status ? String(r.status) : 'published',
  };
}
