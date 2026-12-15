import {useEffect, useLayoutEffect, useRef, useState} from 'react';
import motionManifest from '../lib/cake-motion.json';

type Clip = {src: string; still: string};
const clips: Record<string, Clip> = motionManifest;

export default function CakeArt({glaze,topping,motion='still',motionKey=0}:{glaze?:string;topping?:string;motion?:string;motionKey?:number}) {
  const pour = glaze ? `glaze_${glaze}_pour` : '';
  const drop = glaze && topping ? `topping_${topping}_drop${glaze === 'tiramisu' ? '_tiramisu' : ''}` : '';
  const asset = clips[drop || pour]?.still ?? '/rakit/cake_plain.webp';
  const action = `${motionKey}-${motion}-${pour}-${drop}`;
  const [poured, setPoured] = useState('');
  const name = motion === 'glaze' && poured !== action ? pour : motion === 'still' ? '' : drop;
  const clip = clips[name];
  const id = action + name;
  const [ended, setEnded] = useState('');
  const [started, setStarted] = useState('');
  const [failed, setFailed] = useState('');
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  const last = useRef(asset);
  const [previous, setPrevious] = useState(asset);
  const restingImage = useRef<HTMLImageElement>(null);
  const player = useRef<HTMLVideoElement>(null);
  const playing = Boolean(clip && !reduced && ended !== action);
  useLayoutEffect(() => {
    setPrevious(last.current);
    last.current = asset;
  }, [asset, action]);
  useEffect(() => {
    const video = player.current;
    const still = restingImage.current;
    if (!playing || !video || !still) return;
    let active = true;
    // Decode the mounted resting frame before playback so it can be revealed
    // in the same paint that removes the video and its plain backing image.
    still.decode().then(() => active ? video.play() : undefined).catch(error => {
      if (active && error.name !== 'AbortError') setEnded(action);
    });
    return () => { active = false; };
  }, [action, name, playing]);
  if (playing) {
    const base = name === drop ? clips[pour]?.still : '/rakit/cake_plain.webp';
    const waitingStill = poured === action ? clips[pour]?.still : previous;
    return <div className="cake-art">
      <img key={clip.still} ref={restingImage} className="cake-final" src={clip.still}
        style={{visibility:'hidden'}} alt="" draggable={false}/>
      <img className="cake-previous" src={started === id ? base : waitingStill} alt="" draggable={false}/>
      <div className="cake-film"><video key={id} ref={player} data-clip={name}
        muted playsInline preload="auto" aria-hidden="true" src={clip.src}
        onPlaying={() => setStarted(id)} onError={() => setEnded(action)}
        onEnded={() => {
          if (name === pour && drop && clips[drop]) setPoured(action);
          else setEnded(action);
        }}/></div>
    </div>;
  }
  return <div className="cake-art">{failed !== asset
    ? <img key={asset} ref={restingImage} className="cake-final" src={asset} alt="" draggable={false} onError={() => setFailed(asset)} />
    : <svg viewBox="0 0 240 240" aria-hidden="true"><ellipse cx="120" cy="192" rx="90" ry="12" fill="#ffe4ed"/><rect x="46" y="88" width="148" height="100" rx="44" fill="#FFD88D"/><ellipse cx="120" cy="91" rx="74" ry="32" fill="#FFAA57"/>{glaze&&<path d="M46 90a74 32 0 01148 0v25q-10 16-20 0t-20 8t-20-6t-20 8t-20-8t-20 5t-28-16z" fill={glaze==='dark'?'#6B4331':'#E3C7A6'}/>}{topping&&[65,88,115,142,171].map((x,i)=><ellipse key={x} cx={x} cy={80+i%2*16} rx="9" ry="5" fill={topping==='oreo'?'#2E2430':topping==='scrumble_redvelvet'?'#C23B52':topping==='scrumble_greentea'?'#8FC57A':'#F7D45C'}/>)}</svg>}</div>;
}
