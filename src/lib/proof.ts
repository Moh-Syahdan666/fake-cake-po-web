const MAX=1572864;
export async function compressProof(file: File): Promise<Blob> {
  if(!['image/jpeg','image/png','image/webp'].includes(file.type))throw new Error('Pilih gambar JPEG, PNG, atau WebP.');
  if(file.size>20*1024*1024)throw new Error('Foto terlalu besar. Pilih foto di bawah 20 MB.');
  const src=URL.createObjectURL(file);
  try {
    const img=new Image();img.src=src;await img.decode();
    const scale=Math.min(1,1600/Math.max(img.width,img.height));
    const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(img.width*scale));canvas.height=Math.max(1,Math.round(img.height*scale));
    const context=canvas.getContext('2d');if(!context)throw new Error('Foto belum dapat diproses. Coba foto lain.');
    context.fillStyle='#ffffff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(img,0,0,canvas.width,canvas.height);
    let result:Blob|null=null;
    for(const quality of [0.86,0.72,0.58,0.44]){
      result=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
      if(result && result.size<=300*1024)break;
    }
    if(!result||result.size>MAX)throw new Error('Foto masih terlalu besar. Pilih foto yang lebih kecil (maksimal hasil 1,5 MB).');
    return result;
  }finally{URL.revokeObjectURL(src);}
}
