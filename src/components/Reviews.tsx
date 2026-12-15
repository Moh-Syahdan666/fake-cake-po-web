import type { Review } from '../lib/types';
import './reviews.css';
import {ratingCategories,Stars} from './ReviewRatings';
export {ratingCategories,Stars} from './ReviewRatings';
export default function Reviews({reviews}:{reviews:Review[]}){
  if(!reviews.length)return null;
  const examplesOnly=reviews.every(r=>r.display_name.startsWith('Contoh ulasan'));
  return <section className="reviews-section" aria-labelledby="reviews-title"><div className="section-heading"><p className="eyebrow">{examplesOnly?'Pratinjau ulasan':'Dari pelanggan'}</p><h2 id="reviews-title">{examplesOnly?'Contoh ulasan Fake Cake':'Kata mereka tentang Fake Cake'}</h2>{reviews.length>0&&<p className="muted">{examplesOnly?'Data contoh untuk melihat tampilan ulasan, bukan pengalaman pelanggan.':'Ulasan pilihan dari pelanggan kami.'}</p>}</div><div className="review-list">{reviews.slice(0,5).map(review=><article className="card review-card" key={review.id}><h3>{review.display_name}</h3><blockquote>{review.comment}</blockquote><dl className="review-ratings">{ratingCategories.map(category=><div key={category.key}><dt>{category.label}</dt><dd><Stars value={review[category.key]} label={category.label}/><span className="review-score" aria-hidden="true">{review[category.key]}/5</span></dd></div>)}</dl></article>)}</div></section>;
}
