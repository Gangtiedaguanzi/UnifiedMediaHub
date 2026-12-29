// These checks concern a page the user chose, never a subframe or a CDN.
export function documentBlock(response) {
  const status=response?.status?.();
  if(status===429)return 'rate_limited';
  if(status===401||status===403)return 'auth_required';
  if(status>=400)return 'input_required';
  return null;
}

export function mainDocumentBlock(response,page) {
  try {
    const req=response.request();
    if(req.isNavigationRequest()&&req.frame()===page.mainFrame())return documentBlock(response);
  }catch{} // Worker and pre-frame requests do not establish a main document.
  return null;
}

export function matchesDouyinSource(address,{kind,work,subject}) {
  try {
    const url=new URL(address),q=url.searchParams;
    if(url.protocol!=='https:'||url.username||url.password||url.port||
       !['www.douyin.com','douyin.com','www.iesdouyin.com','iesdouyin.com'].includes(url.hostname))return false;
    const modal=q.getAll('modal_id');
    if(kind==='single'){
      if(!work||modal.length>1||modal.length===1&&modal[0]!==work)return false;
      const direct=url.pathname.match(/^\/(?:share\/)?(?:video|note|slides)\/(\d+)\/?$/);
      return direct?direct[1]===work:modal.length===1&&/^\/(?:(?:jingxuan|discover|user\/[A-Za-z0-9_-]+)\/?)?$/.test(url.pathname);
    }
    if(!subject||url.pathname.match(/^\/user\/([A-Za-z0-9_-]+)\/?$/)?.[1]!==subject||modal.length)return false;
    const tabs=q.getAll('showTab'),sub=q.getAll('showSubTab');
    if(tabs.length>1||sub.length>0||q.has('folder_id'))return false;
    const choices={profile:['post'],liked:['like'],saved:['favorite_collection','collect','collection']};
    return !tabs.length||!!choices[kind]?.includes(tabs[0]);
  }catch{return false;}
}

// Match only the selected detail in the dedicated main frame. A late
// response may arrive after scanPage has handed this work to the downloader.
export function selectedDetailRequest(request,page,work) {
  try {
    const u=new URL(request.url()),ids=u.searchParams.getAll('aweme_id');
    return request.frame()===page.mainFrame()&&!request.serviceWorker?.()&&
      ['https://www.douyin.com','https://www.iesdouyin.com'].includes(u.origin)&&
      !u.username&&!u.password&&u.pathname.endsWith('/aweme/detail/')&&
      ids.length===1&&ids[0]===work;
  }catch{return false;}
}
