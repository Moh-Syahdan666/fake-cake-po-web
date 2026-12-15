export const ratingCategories = [{key: 'taste_rating', label: 'Rate'}] as const;
export function Stars({value,label}:{value:number;label:string}){
  return <span className="review-stars" role="img" aria-label={`${label}: ${value} dari 5 bintang`}><span aria-hidden="true">{[1,2,3,4,5].map(n=><span key={n} className={n<=value?'star-filled':'star-empty'}>★</span>)}</span></span>;
}
