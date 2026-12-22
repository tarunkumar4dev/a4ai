import React, { useState } from 'react';
import { Flashcard } from '@/data/flashcardTypes';
import { motion, AnimatePresence } from 'framer-motion';
import { getCardTypeColor } from '@/data/flashcardUtils';

interface FlashcardCardProps {
  card: Flashcard;
  isFlipped: boolean;
  onFlip: () => void;
  currentNumber: number;
  totalCards: number;
}

export default function FlashcardCard({
  card,
  isFlipped,
  onFlip,
  currentNumber,
  totalCards
}: FlashcardCardProps) {
  const [isAnimating, setIsAnimating] = useState(false);

  const handleFlip = () => {
    if (isAnimating) return;
    setIsAnimating(true);
    onFlip();
    setTimeout(() => setIsAnimating(false), 600);
  };

  // Support both question/answer and front/back formats
  const question = card.question || card.front || '';
  const answer = card.answer || card.back || '';

  return (
    <div className="relative w-full max-w-2xl mx-auto">
      {/* Card counter */}
      <div className="absolute -top-12 right-0 bg-white/90 backdrop-blur-sm rounded-2xl px-4 py-2 shadow-lg">
        <span className="text-sm font-semibold text-slate-700">
          Card {currentNumber} of {totalCards}
        </span>
      </div>

      {/* 3D Card Container */}
      <div className="relative w-full h-80 md:h-96 perspective-1200">
        <motion.div
          className="relative w-full h-full preserve-3d"
          animate={{ rotateY: isFlipped ? 180 : 0 }}
          transition={{
            duration: 0.7,
            ease: [0.23, 1, 0.32, 1]
          }}
          onClick={handleFlip}
          style={{ transformStyle: 'preserve-3d' }}
        >
          {/* Front of Card */}
          <div className="absolute inset-0 w-full h-full backface-hidden rounded-2xl overflow-hidden border border-[#E5E7EB] bg-white shadow-[0_12px_32px_rgba(17,17,17,0.06)]">
            <div className="absolute inset-x-0 top-0 h-1 bg-[#111111]" />
            
            <div className="relative z-10 h-full flex flex-col items-center justify-center p-8 text-center">
              <div className="mb-6">
                <div className={`inline-flex px-3 py-1 rounded-md border border-[#E5E7EB] ${getCardTypeColor(card.type)} text-[11px] font-bold uppercase tracking-[0.06em] mb-4`}>
                  {card.type}
                </div>
                <div className="w-12 h-12 rounded-xl bg-[#111111] flex items-center justify-center mb-4 mx-auto">
                  <span className="text-white text-lg font-extrabold">Q</span>
                </div>
                <p className="text-[11px] font-bold text-[#D93F4D] uppercase tracking-[0.08em] mb-2">
                  Recall Prompt
                </p>
              </div>
              
              <h3 className="text-xl md:text-2xl font-bold text-[#1B1B1B] leading-snug mb-8 px-4">
                {question}
              </h3>
              
              <div className="absolute bottom-6 left-0 right-0">
                <div className="flex items-center justify-center gap-2 text-xs font-medium text-[#5D6570]">
                  <span className="inline-flex h-1.5 w-1.5 rounded-full bg-[#D93F4D]"></span>
                  <span>Click or press Space to reveal answer</span>
                </div>
              </div>
            </div>
          </div>

          {/* Back of Card */}
          <div 
            className="absolute inset-0 w-full h-full backface-hidden rounded-2xl overflow-hidden border border-[#047857]/30 bg-[#111111] shadow-[0_12px_32px_rgba(17,17,17,0.14)]"
            style={{ transform: 'rotateY(180deg)' }}
          >
            <div className="absolute inset-x-0 top-0 h-1 bg-[#047857]" />
            
            <div className="relative z-10 h-full flex flex-col items-center justify-center p-8 text-center">
              <div className="mb-6">
                <div className="w-12 h-12 rounded-xl bg-[#047857] flex items-center justify-center mb-4 mx-auto">
                  <span className="text-white text-lg font-extrabold">A</span>
                </div>
                <p className="text-[11px] font-bold text-[#6EE7B7] uppercase tracking-[0.08em] mb-2">
                  Answer
                </p>
              </div>
              
              <div className="text-lg md:text-xl font-semibold text-white leading-relaxed mb-8 px-4 whitespace-pre-line">
                {answer}
              </div>
              
              <div className="absolute bottom-6 left-0 right-0">
                <div className="flex items-center justify-center gap-2 text-xs font-medium text-white/75">
                  <span className="inline-flex h-1.5 w-1.5 rounded-full bg-[#6EE7B7]"></span>
                  <span>Click again to return to prompt</span>
                </div>
              </div>
            </div>
          </div>
        </motion.div>
      </div>

      {/* Keyboard hint */}
      <div className="mt-6 text-center">
        <p className="text-xs text-slate-500">
          <kbd className="px-2 py-1 bg-slate-100 rounded text-slate-700">Space</kbd> to flip • 
          <kbd className="px-2 py-1 bg-slate-100 rounded text-slate-700 mx-2">← →</kbd> to navigate • 
          <kbd className="px-2 py-1 bg-slate-100 rounded text-slate-700">Enter</kbd> for next
        </p>
      </div>
    </div>
  );
}