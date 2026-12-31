export function applyMediaSelection(original, resolved) {
  if (original.contentId !== resolved.contentId)
    throw new Error("media_selection_changed");
  // Even a partial scan establishes a lower bound on media already seen.
  const refreshed = new Map(resolved.media.map(asset => [asset.index, asset.kind]));
  if (refreshed.size !== resolved.media.length ||
      original.media.some(asset => refreshed.get(asset.index) !== asset.kind))
    throw new Error("media_selection_changed");
  if (!original.mediaResolved) return resolved;
  const allowed = new Map(
    original.media.map((asset) => [asset.index, asset]),
  );
  const media = resolved.media.filter((asset) => allowed.has(asset.index));
  return { ...resolved, media:media.map(asset=>{
    const old=allowed.get(asset.index);
    // A refreshed Kuaishou manifest can offer a different rendition at the
    // same file position. Reuse only when the new hints are compatible.
    if(resolved.platform==='kuaishou'&&old?.reuseFrom){
      if(asset.expectedBytes&&asset.expectedBytes!==old.reuseBytes)return asset;
      if(asset.width&&asset.height&&old.width&&old.height&&asset.width*asset.height>old.width*old.height)return asset;
    }
    return old?.reuseFrom?{...asset,reuseFrom:old.reuseFrom,reuseSha256:old.reuseSha256,reuseBytes:old.reuseBytes}:asset;
  }) };
}
