import {open} from 'node:fs/promises';

const invalid=()=>{throw new Error('invalid_media');};

// A Kuaishou save may return a cover or a header-only response with status 200.
// Check the envelope before publishing the part or reusing an older receipt.
// This is deliberately a bounded structural check, not a playback claim.
export async function checkKuaishouFile(file,asset,first,bytes,signal){
  const iso=first.toString('latin1',4,8)==='ftyp';
  if(asset.kind==='image'){
    // None of the supported Kuaishou still formats is an ISO BMFF container.
    if(iso||bytes<=12)invalid();
    if(first.toString('latin1',0,4)==='RIFF'){
      if(bytes<20||first.readUInt32LE(4)+8!==bytes)invalid();
    }else if(first[0]===0x89){
      // A PNG can arrive without Content-Length. Require the full IEND chunk.
      if(bytes<45)invalid();
      signal?.throwIfAborted();
      const fd=await open(file,'r');
      try{
        const tail=Buffer.alloc(12);
        if((await fd.read(tail,0,12,bytes-12)).bytesRead!==12||
          !tail.equals(Buffer.from('0000000049454e44ae426082','hex')))invalid();
      }finally{await fd.close();}
    }
    return;
  }
  if(asset.extension==='webm'){
    if(iso||bytes<=12||!first.subarray(0,4).equals(Buffer.from('1a45dfa3','hex')))invalid();
    return;
  }
  if(!iso||!['mp4','mov'].includes(asset.extension))invalid();
  const fd=await open(file,'r');
  try{
    const header=Buffer.alloc(16);
    let budget=4096,video=false,payload=false;
    async function read(at,n){
      signal?.throwIfAborted();
      if((await fd.read(header,0,n,at)).bytesRead!==n)invalid();
    }
    // Descend only into the boxes needed to check for a declared video track.
    // Skip the media payload by offset, including in large (64-bit) files.
    async function inspect(start,end,depth){
      for(let at=start;at<end;){
        if(--budget<0||end-at<8)invalid();
        await read(at,8);
        let size=header.readUInt32BE(0),body=at+8;
        const type=header.toString('latin1',4,8);
        if(size===1){
          if(end-at<16)invalid();
          await read(body,8);body+=8;
          size=Number(header.readBigUInt64BE(0));
        }else if(size===0)size=end-at;
        if(!Number.isSafeInteger(size)||size<body-at||size>end-at)invalid();
        const next=at+size;
        if(at===0&&(type!=='ftyp'||next-body<8))invalid();
        if(depth===0&&type==='mdat'&&next>body)payload=true;
        if(type===['moov','trak','mdia'][depth])await inspect(body,next,depth+1);
        else if(depth===3&&type==='hdlr'&&next-body>=12){
          await read(body+8,4);
          if(header.toString('latin1',0,4)==='vide')video=true;
        }
        at=next;
      }
    }
    await inspect(0,bytes,0);
    if(!video||!payload)invalid();
  }finally{await fd.close();}
}
