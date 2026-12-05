import React from 'react';
import { ArrowRight, ShieldCheck, PhoneCall, CheckCircle2, Sparkles } from 'lucide-react';
import { Link } from 'react-router-dom';
import ctaLaunchSvg from '../assets/illustrations/misc/cta-launch.svg';
import { CTAIllustration } from './illustrations/VectorIllustrations';
import Tilt3D from './Spatial3D';
import { useSiteSettings } from '../context/SiteSettingsContext';
import { formatSeatDeposit } from '../lib/seatDeposit';
import { illustrationImageFor, illustrationAltFor, isRasterArtwork } from '../data/siteImages';

export default function CallToAction({ onOpenLeadModal }) {
  const { settings } = useSiteSettings();
  // Settings → Deposit, the same figure the header menu and the cards print.
  const depositAmount = formatSeatDeposit(settings);
  // Admin → Content → Website Images → "3D artwork": an uploaded PNG/JPG here
  // replaces the shipped drawing, an empty slot keeps it.
  const art = illustrationImageFor(settings, 'cta-launch');
  // A photo needs a fixed frame to fill; the shipped drawing keeps its own
  // intrinsic height so the serpent artwork is never cropped.
  const artIsPhoto = isRasterArtwork(art);

  return (
    <section className="aft-cloud py-12 sm:py-16 relative z-10 bg-[#F7F7F5] overflow-hidden">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Asymmetrical High-Impact CTA Container */}
        <div className="rounded-3xl bg-gradient-to-br from-[rgb(var(--tw-ink-900))] via-[rgb(var(--tw-ink-900))] to-[#0d1c10] text-[#F7F7F5] border border-[rgb(var(--tw-blue-700))] shadow-2xl aft-panel-3d aft-sheen p-6 sm:p-6 lg:p-8 relative overflow-hidden text-left">
          {/* Radial Ambient Glows */}
          <div className="absolute -top-32 -right-32 w-[500px] h-[500px] bg-[radial-gradient(circle,rgba(255, 90, 90,0.18),transparent_70%)] pointer-events-none" />
          <div className="absolute -bottom-32 -left-32 w-[500px] h-[500px] bg-[radial-gradient(circle,rgba(158,79,143,0.15),transparent_70%)] pointer-events-none" />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-7 items-center relative z-10">
            {/* Copy Column (7 cols) */}
            <div className="lg:col-span-7 space-y-4">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[rgb(var(--tw-blue-700)/80%)] border border-[rgb(var(--tw-gold-500)/40%)] text-[color:rgb(var(--tw-gold-400))] text-xs font-bold font-heading uppercase tracking-wider shadow-xs">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Selective Admissions · Spring 2027 Cohort Active</span>
              </div>

              <h2 className="text-3xl sm:text-5xl font-black font-heading text-white leading-[1.15] tracking-tight">
                Take command of your engineering career today.
              </h2>

              <p className="text-base sm:text-lg text-[#FFD9D9]/90 max-w-2xl leading-relaxed">
                {`Cohorts are strictly capped at 25 fellows per specialization to maintain intensive 1-on-1 faculty code reviews. Schedule a consultation with an academic advisor or secure your cohort seat with a ${depositAmount} deposit.`}
              </p>

              {/* High-Impact Guarantees */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-xs text-[#FFD9D9]">
                <div className="flex items-center gap-2 p-2.5 rounded-xl bg-white/5 border border-white/10">
                  <CheckCircle2 className="w-4 h-4 text-[color:rgb(var(--tw-gold-400))] shrink-0" />
                  <span data-no-edit="true" className="font-semibold">{`${depositAmount} Seat Deposit Guarantee`}</span>
                </div>
                <div className="flex items-center gap-2 p-2.5 rounded-xl bg-white/5 border border-white/10">
                  <CheckCircle2 className="w-4 h-4 text-[color:rgb(var(--tw-gold-400))] shrink-0" />
                  <span>No Upfront Full Tuition</span>
                </div>
                <div className="flex items-center gap-2 p-2.5 rounded-xl bg-white/5 border border-white/10">
                  <CheckCircle2 className="w-4 h-4 text-[color:rgb(var(--tw-gold-400))] shrink-0" />
                  <span>Direct Advisor Response &lt;24h</span>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="pt-4 flex flex-col sm:flex-row items-center gap-4">
                <button
                  onClick={onOpenLeadModal}
                  className="elms-btn-primary !bg-[rgb(var(--tw-gold-600))] !text-white hover:!bg-[rgb(var(--tw-gold-600))] !py-3.5 !px-7 !text-sm w-full sm:w-auto justify-center group cursor-pointer shadow-lg"
                >
                  <span>Schedule Admissions Call</span>
                  <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
                </button>

                <Link
                  to="/checkout"
                  className="inline-flex items-center justify-center gap-2 px-7 py-3.5 text-white hover:text-[#FFD9D9] font-bold text-sm transition-all border-2 border-white/30 hover:border-white rounded-full text-center w-full sm:w-auto hover:bg-white/10"
                >
                  <span data-no-edit="true">Enroll Now</span>
                </Link>
              </div>
            </div>

            {/* Visual Column (5 cols): the client's own artwork (admin-managed) */}
            <div className="lg:col-span-5 flex justify-center items-center">
              <div className="w-full max-w-sm relative group aft-3d-scene aft-aura">
                <Tilt3D
                  slot="cta-launch"
                  src={art}
                  fallbackSrc={ctaLaunchSvg}
                  width="400"
                  height="307"
                  alt={illustrationAltFor(settings, 'cta-launch', 'Launch Your Tech Career')}
                  className={
                    artIsPhoto
                      ? 'w-full aspect-[4/3] object-cover rounded-2xl ring-1 ring-white/15 shadow-2xl'
                      : 'w-full h-auto'
                  }
                  intensity={16}
                  idle={8}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
