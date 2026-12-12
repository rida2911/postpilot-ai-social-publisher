import { Bookmark, Globe2, Heart, MessageCircle, MoreHorizontal, Send, Share2, ThumbsUp } from 'lucide-react';
import type { Platform } from '../lib/types';

interface Props {
  platform: Platform;
  businessName: string;
  caption: string;
  cta: string;
  hashtags: string[];
  imageIdea?: string | null;
}

function Avatar({ name }: { name: string }) {
  return (
    <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-500 to-fuchsia-500 text-sm font-bold text-white">
      {name[0]}
    </div>
  );
}

function ImagePlaceholder({ idea }: { idea?: string | null }) {
  return (
    <div className="flex aspect-square w-full items-center justify-center bg-gradient-to-br from-indigo-100 via-fuchsia-50 to-amber-50 p-6 text-center">
      <p className="text-xs italic leading-relaxed text-slate-500">📷 {idea || 'Image goes here'}</p>
    </div>
  );
}

/** Realistic-looking previews so reviewers judge the post the way followers will see it. */
export function PostPreview({ platform, businessName, caption, cta, hashtags, imageIdea }: Props) {
  const handle = businessName.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (platform === 'instagram') {
    return (
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white text-[13px]">
        <div className="flex items-center gap-2.5 px-3 py-2.5">
          <div className="rounded-full bg-gradient-to-tr from-amber-400 via-rose-500 to-fuchsia-600 p-[2px]">
            <div className="rounded-full bg-white p-[1.5px]">
              <Avatar name={businessName} />
            </div>
          </div>
          <span className="flex-1 font-semibold">{handle}</span>
          <MoreHorizontal className="h-4 w-4 text-slate-500" />
        </div>
        <ImagePlaceholder idea={imageIdea} />
        <div className="flex items-center gap-4 px-3 pt-3 text-slate-800">
          <Heart className="h-5 w-5" />
          <MessageCircle className="h-5 w-5" />
          <Send className="h-5 w-5" />
          <Bookmark className="ml-auto h-5 w-5" />
        </div>
        <div className="space-y-1 px-3 pb-3 pt-2 leading-relaxed">
          <p className="whitespace-pre-line">
            <span className="mr-1 font-semibold">{handle}</span>
            {caption}
            {cta && `\n\n${cta}`}
          </p>
          {hashtags.length > 0 && <p className="text-[#00376b]">{hashtags.map((h) => `#${h}`).join(' ')}</p>}
        </div>
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white text-[13px]">
      <div className="flex items-center gap-2.5 px-3 pt-3">
        <Avatar name={businessName} />
        <div className="flex-1">
          <p className="font-semibold">{businessName}</p>
          <p className="flex items-center gap-1 text-[11px] text-slate-500">
            Just now · <Globe2 className="h-3 w-3" />
          </p>
        </div>
        <MoreHorizontal className="h-4 w-4 text-slate-500" />
      </div>
      <div className="space-y-2 px-3 py-2.5 leading-relaxed">
        <p className="whitespace-pre-line">
          {caption}
          {cta && `\n\n${cta}`}
        </p>
        {hashtags.length > 0 && <p className="text-[#1877F2]">{hashtags.slice(0, 5).map((h) => `#${h}`).join(' ')}</p>}
      </div>
      <ImagePlaceholder idea={imageIdea} />
      <div className="grid grid-cols-3 border-t border-slate-100 py-1.5 text-xs font-semibold text-slate-500">
        <span className="flex items-center justify-center gap-1.5"><ThumbsUp className="h-4 w-4" /> Like</span>
        <span className="flex items-center justify-center gap-1.5"><MessageCircle className="h-4 w-4" /> Comment</span>
        <span className="flex items-center justify-center gap-1.5"><Share2 className="h-4 w-4" /> Share</span>
      </div>
    </div>
  );
}
