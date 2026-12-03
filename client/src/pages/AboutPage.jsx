import React from 'react';
import {
  Shield,
  Award,
  Users,
  CheckCircle2,
  Globe,
  Building2,
  Sparkles,
  Target,
  Laptop,
  BookOpen,
  ChevronRight,
  Check,
  Compass,
  ArrowRight,
  MapPin,
  FileCheck,
  Linkedin,
  Terminal,
  FileCode2,
  Handshake,
  BadgeCheck,
  Rocket,
  Briefcase,
  TrendingUp
} from 'lucide-react';
import {
  DEFAULT_LEADERSHIP,
  DEFAULT_SISTER_COMPANY,
  DEFAULT_PEDAGOGY
} from '../data/siteContent';
import Navbar from '../components/Navbar';
import PageBanner from '../components/PageBanner';
import Tilt3D from '../components/Spatial3D';
import { illustrationImageFor, illustrationAltFor, isRasterArtwork } from '../data/siteImages';
import TrustMarquee from '../components/TrustMarquee';
import Footer from '../components/Footer';
import { Link } from 'react-router-dom';
import engineeringTeamSvg from '../assets/illustrations/about/engineering-team.svg';
import missionGrowthSvg from '../assets/illustrations/about/mission-growth.svg';
import visionGlobalSvg from '../assets/illustrations/about/vision-global.svg';
import {
  MissionIllustration,
  VisionIllustration
} from '../components/illustrations/VectorIllustrations';
import { useSiteSettings } from '../context/SiteSettingsContext';
import FaqAccordion from '../components/common/FaqAccordion';

export default function AboutPage() {
  const { settings } = useSiteSettings();
  const about = settings?.aboutCMS || {};

  /**
   * Admin → About page visibility. An inactive section is hidden on the public
   * site but its content stays in the database, so it can be switched back on.
   */
  const sectionFlags = settings?.aboutSections || {};
  const show = (key) => sectionFlags[key] !== false;

  // Leadership / pedagogy / sister-company content (admin override, static fallback).
  //
  // An EMPTY saved roster means "nobody": falling back to the coded list here used
  // to resurrect a team the admin had just deleted. `active: false` members are
  // skipped too, so "deactivate all" empties the section without losing any bio —
  // and with an empty list the whole section (heading included) disappears.
  const leadership = Array.isArray(settings?.leadership)
    ? settings.leadership.filter((l) => l.active !== false)
    : DEFAULT_LEADERSHIP;
  const pedagogy = { ...DEFAULT_PEDAGOGY, ...(settings?.pedagogy || {}) };
  const sisterCompany = { ...DEFAULT_SISTER_COMPANY, ...(settings?.sisterCompany || {}) };

  // Uploaded photos are framed to fill their card; the shipped line-art stays
  // fully visible (see isRasterArtwork in data/siteImages.js).
  const missionArt = illustrationImageFor(settings, 'about-mission');
  const worldwideArt = illustrationImageFor(settings, 'about-worldwide');

  const pedagogyIcons = { Terminal, FileCode2, Award, Shield, Rocket, Target, BookOpen };
  const pillars = [
    {
      num: '01',
      title: 'Applied Engineering over Passive Theory',
      desc: 'No prerecorded monologues or toy demonstrations. Every curriculum unit is anchored around production-grade code: training LLM agents with LangChain, architecting multi-node Kubernetes clusters, or running penetration testing engagements against realistic virtual networks.',
      points: [
        'Direct source code reviews by senior practitioners',
        'Real telemetry and production CI/CD pipelines',
        'Open-source contribution integration'
      ]
    },
    {
      num: '02',
      title: 'US-Accredited Digital Mastery Credentials',
      desc: 'Graduates earn verifiable credentials registered in the public American FutureTech registry. Each certificate includes a unique verification identifier, cryptographic hash, and syllabus breakdown ready for direct recruiter review.',
      points: [
        'Permanent public verification registry',
        'Sheridan, Wyoming registered corporate seal',
        'Sharable on LinkedIn & candidate portfolios'
      ]
    },
    {
      num: '03',
      title: 'Live Interactive Masterclass Cohorts',
      desc: 'Our fellowship tracks are structured around small, selective cohorts meeting live each weekend. You engage directly with instructors in real-time debugging labs, architectural defenses, and collaborative peer programming sessions.',
      points: [
        'Weekend live 2-hour interactive sessions',
        'Dedicated private cohort Discord channels',
        'Office hours for 1-on-1 code walkthroughs'
      ]
    },
    {
      num: '04',
      title: 'Outcome-Obsessed Career Architecture',
      desc: 'Technical competence must translate into professional mobility. Every program includes dedicated career advising: algorithmic ATS resume rewrites, high-pressure technical mock interviews, and direct introductions across our vetted hiring network.',
      points: [
        'ATS resume overhaul with quantified metrics',
        'FAANG-caliber behavioral & system design mocks',
        'Direct referral network of 100+ hiring partners'
      ]
    }
  ];

  return (
    <div className="min-h-screen bg-[#F7F7F5] text-slate-800 font-sans antialiased selection:bg-[rgb(var(--tw-gold-500))] selection:text-[color:rgb(var(--tw-ink-900))] relative">
      <Navbar />

      {/* Admin photo strip (Content → Website Images). */}
      <PageBanner pageKey="about" />

      <main className="pt-28 pb-10">

        <TrustMarquee />

        {/* Editorial Magazine Hero Header */}
        {show('hero') && (
        <section className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-7xl pt-6 pb-12 text-left">
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[rgb(var(--tw-sand-200))] border border-[rgb(var(--tw-gold-500)/40%)] text-[color:rgb(var(--tw-ink-900))] text-xs font-bold font-heading uppercase tracking-wider mb-6">
            <Building2 className="w-3.5 h-3.5 text-[color:rgb(var(--tw-blue-700))]" />
            <span>US REGISTERED ACADEMIC INSTITUTE</span>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-end">
            <div className="lg:col-span-8 space-y-4">
              <h1 className="text-3xl sm:text-5xl lg:text-6xl font-black font-heading tracking-tight text-[color:rgb(var(--tw-ink-900))] leading-[1.1]">
                Pioneering Applied <span className="highlight">Emerging Tech</span> Education for the Global Workforce.
              </h1>
              <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-3xl">
                Founded with a singular standard: technical excellence forged through hands-on production code, verified by accredited US credentials, and accelerated into elite technology careers.
              </p>
            </div>

            {/* Quick Badges Cluster */}
            <div className="lg:col-span-4 flex flex-col gap-2.5">
              <div className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-gray-200 shadow-xs text-xs font-semibold text-gray-700">
                <MapPin className="w-4 h-4 text-[color:rgb(var(--tw-blue-700))]" />
                <span>Incorporated: Sheridan, Wyoming, USA</span>
              </div>
              <div className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-gray-200 shadow-xs text-xs font-semibold text-gray-700">
                <Shield className="w-4 h-4 text-[color:rgb(var(--tw-blue-700))]" />
                <span>200+ Enterprise Hiring Network</span>
              </div>
              <div className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white border border-gray-200 shadow-xs text-xs font-semibold text-gray-700">
                <FileCheck className="w-4 h-4 text-[color:rgb(var(--tw-blue-700))]" />
                <span>Cryptographically Verifiable Diplomas</span>
              </div>
            </div>
          </div>
        </section>
        )}

        {/* ========================================================================= */}
        {/* EDITORIAL 2-COLUMN STORY: STATEMENT (40%) vs CLIENT VERBATIM COPY (60%)     */}
        {/* ========================================================================= */}
        {show('missionVision') && (
        <section className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-7xl mb-10 text-left">
          <div className="bg-white border border-gray-200 rounded-3xl p-5 sm:p-6 lg:p-7 shadow-xl">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-7 items-start">
              
              {/* Left Column (40% - 5 cols): Bold Manifesto & Mission Visual */}
              <div className="lg:col-span-5 space-y-4">
                <div className="p-6 rounded-2xl bg-[#f8fafc] border border-gray-200/80 space-y-4">
                  <div className="text-xs font-mono font-bold uppercase tracking-widest text-[color:rgb(var(--tw-blue-700))]">
                    Institutional Statement
                  </div>
                  <h2 className="text-xl sm:text-2xl font-black font-heading text-[color:rgb(var(--tw-ink-900))] leading-snug">
                    Building the next generation of applied technology leaders.
                  </h2>
                  <p className="text-xs sm:text-sm text-gray-600 leading-relaxed font-sans">
                    We combine the academic rigor of premier North American computer science curricula with the pragmatic urgency of Silicon Valley engineering sprints.
                  </p>
                </div>

                {/* Client artwork slot: About mission & growth */}
                <div className="p-4 rounded-2xl bg-[#F7F7F5] border border-[rgb(var(--tw-blue-700)/20%)] flex items-center justify-center aft-3d-scene aft-aura">
                  <Tilt3D
                    slot="about-mission"
                    src={missionArt}
                    fallbackSrc={missionGrowthSvg}
                    alt={illustrationAltFor(settings, 'about-mission', 'American FutureTech Mission & Growth')}
                    className={
                      isRasterArtwork(missionArt)
                        ? 'w-full max-w-sm aspect-[4/3] object-cover rounded-xl'
                        : 'w-full max-w-xs h-auto object-contain'
                    }
                    delay={0.05}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <div className="font-mono text-gray-600 text-[10px] uppercase">Governance</div>
                    <div className="font-bold text-[color:rgb(var(--tw-ink-900))] mt-0.5">Wyoming Charter</div>
                  </div>
                  <div className="p-3 rounded-xl bg-gray-50 border border-gray-100">
                    <div className="font-mono text-gray-600 text-[10px] uppercase">Delivery</div>
                    <div className="font-bold text-[color:rgb(var(--tw-ink-900))] mt-0.5">100% Live Masterclasses</div>
                  </div>
                </div>
              </div>

              {/* Right Column (60% - 7 cols): Client Verbatim Copy & Mission/Vision Bento */}
              <div className="lg:col-span-7 space-y-4">
                <div>
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[rgb(var(--tw-sand-200))] text-[color:rgb(var(--tw-ink-900))] font-bold text-xs mb-3">
                    <Globe className="w-3.5 h-3.5 text-[color:rgb(var(--tw-blue-700))]" />
                    <span>ABOUT AMERICAN FUTURETECH</span>
                  </div>
                  <h3 className="text-xl sm:text-2xl font-black font-heading text-[color:rgb(var(--tw-ink-900))] mb-4">
                    {about.headline || 'Bridging the Divide Between Academia and Global Industry'}
                  </h3>
                  
                  {/* CLIENT VERBATIM TEXT - CMS BACKED WITH 100% PRESERVATION FALLBACK */}
                  <div className="space-y-4 text-sm sm:text-base text-gray-700 leading-relaxed font-sans">
                    {about.bodyParagraphs && about.bodyParagraphs.length > 0 ? (
                      about.bodyParagraphs.map((para, i) => (
                        <p key={i}>{para}</p>
                      ))
                    ) : (
                      <>
                        <p>
                          American FutureTech is a globally recognized professional education and workforce development institute offering industry-aligned certification programs designed to bridge the gap between academic learning and industry demands.
                        </p>
                        <p>
                          We partner with leading corporate enterprises, subject-matter experts, and top educators to deliver practical, career-defining learning experiences in high-growth domains including Data Science, Cybersecurity, Cloud & DevOps, Artificial Intelligence, and Product Management.
                        </p>
                        <p>
                          Our mission is to democratize high-quality, outcome-oriented tech education and empower individuals worldwide with verified job-ready skills, recognized certifications, and comprehensive placement support.
                        </p>
                      </>
                    )}
                  </div>
                </div>

                {/* Mission & Vision Bento Cards with Sourced Vector SVGs */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-4 border-t border-gray-100">
                  {/* Mission Card */}
                  <div className="p-6 rounded-2xl bg-[#F7F7F5] border border-[rgb(var(--tw-blue-700)/20%)] flex flex-col justify-between space-y-4 hover:shadow-md transition-shadow">
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-[rgb(var(--tw-sand-200))] text-[color:rgb(var(--tw-ink-900))] flex items-center justify-center font-bold text-xs">
                            <Target className="w-4 h-4 text-[color:rgb(var(--tw-blue-700))]" />
                          </div>
                          <span className="text-[10px] font-mono font-bold uppercase text-[color:rgb(var(--tw-blue-700))] bg-[rgb(var(--tw-sand-200))] px-2 py-0.5 rounded-full">
                            Charter Goal
                          </span>
                        </div>
                        <div className="w-8 h-8 opacity-80">
                          <img src={missionGrowthSvg} alt="Mission Goal" className="w-full h-full object-contain" />
                        </div>
                      </div>
                      <h4 className="text-lg font-black font-heading text-[color:rgb(var(--tw-ink-900))] mb-2">
                        {about.missionTitle || 'Our Institutional Mission'}
                      </h4>
                      <p className="text-xs text-gray-600 leading-relaxed">
                        {about.missionText || 'To empower 100,000+ students, professionals, and career changers worldwide with hands-on technical skills, industry-recognized certifications, and direct pathways to high-paying tech careers by delivering affordable, practical, and mentor-guided education.'}
                      </p>
                    </div>
                    <div className="text-[11px] font-mono text-[color:rgb(var(--tw-blue-700))] font-bold pt-2 border-t border-[rgb(var(--tw-blue-700)/10%)]">
                      {about.missionTarget || 'Target: 100,000+ Certified Tech Leaders'}
                    </div>
                  </div>

                  {/* Vision Card */}
                  <div className="p-6 rounded-2xl bg-[#fdf8fc] border border-[rgb(var(--tw-blue-700)/20%)] flex flex-col justify-between space-y-4 hover:shadow-md transition-shadow">
                    <div>
                      <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2.5">
                          <div className="w-9 h-9 rounded-xl bg-[#FEE7E7] text-[color:rgb(var(--tw-blue-800))] flex items-center justify-center font-bold text-xs">
                            <Sparkles className="w-4 h-4 text-[color:rgb(var(--tw-blue-700))]" />
                          </div>
                          <span className="text-[10px] font-mono font-bold uppercase text-[color:rgb(var(--tw-blue-700))] bg-[#FEE7E7] px-2 py-0.5 rounded-full">
                            Global Standard
                          </span>
                        </div>
                        <div className="w-8 h-8 opacity-80">
                          <img src={visionGlobalSvg} alt="Global Vision" className="w-full h-full object-contain" />
                        </div>
                      </div>
                      <h4 className="text-lg font-black font-heading text-[color:rgb(var(--tw-ink-900))] mb-2">
                        {about.visionTitle || 'Our Global Vision'}
                      </h4>
                      <p className="text-xs text-gray-600 leading-relaxed">
                        {about.visionText || "To be the world's most trusted workforce transformation institute, bridging the gap between talent and technology, creating equal opportunities for global learners, and driving the future of work."}
                      </p>
                    </div>
                    <div className="text-[11px] font-mono text-[color:rgb(var(--tw-blue-700))] font-bold pt-2 border-t border-[rgb(var(--tw-blue-700)/10%)]">
                      {about.visionTagline || 'Global Workforce Transformation Standard'}
                    </div>
                  </div>
                </div>

              </div>

            </div>
          </div>
        </section>
        )}

        {/* Institutional 4-Pillar Academic Charter */}
        {show('charter') && (
        <section className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-7xl mb-12 text-left">
          <div className="text-center max-w-2xl mx-auto mb-8">
            <h2 className="text-2xl sm:text-4xl font-black font-heading text-[color:rgb(var(--tw-ink-900))] tracking-tight">
              Our Academic & Engineering Charter
            </h2>
            <p className="text-gray-600 text-sm mt-2">
              Four fundamental principles governing every fellowship curriculum, sandbox laboratory, and mentor interaction.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {pillars.map((p) => (
              <div
                key={p.num}
                className="bg-white border border-gray-200 rounded-3xl p-6 sm:p-6 flex flex-col justify-between text-left shadow-xs hover:border-[rgb(var(--tw-ink-900)/30%)] hover:shadow-lg transition-all group"
              >
                <div>
                  <div className="flex items-center justify-between mb-4">
                    <span className="text-xs font-mono font-black px-3 py-1 rounded-full bg-[rgb(var(--tw-ink-900))] text-[color:rgb(var(--tw-gold-400))]">
                      PILLAR {p.num}
                    </span>
                    <span className="text-[11px] text-gray-600 font-mono">Academic Standard</span>
                  </div>

                  <h3 className="text-xl font-bold font-heading text-[color:rgb(var(--tw-ink-900))] mb-2.5 group-hover:text-[color:rgb(var(--tw-blue-700))] transition-colors">
                    {p.title}
                  </h3>

                  <p className="text-xs sm:text-sm text-gray-600 leading-relaxed mb-4">
                    {p.desc}
                  </p>

                  <div className="space-y-2 pt-2 border-t border-gray-100">
                    {p.points.map((pt, ptIdx) => (
                      <div key={ptIdx} className="flex items-center gap-2 text-xs text-gray-700 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[color:rgb(var(--tw-blue-700))] shrink-0" />
                        <span>{pt}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
        )}

        {/* ── Build-First Pedagogy + Institutional Stats ─────────────────── */}
        {pedagogy.enabled !== false && show('pedagogy') && (
          <section className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-7xl mb-10 text-left">
            <div className="rounded-3xl bg-white border border-gray-200 shadow-sm p-5 sm:p-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                <div className="lg:col-span-7">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[rgb(var(--tw-sand-200))] border border-[rgb(var(--tw-gold-500)/40%)] text-[color:rgb(var(--tw-ink-900))] text-xs font-bold font-heading uppercase tracking-wider mb-4">
                    <Sparkles className="w-3.5 h-3.5 text-[color:rgb(var(--tw-blue-700))]" />
                    <span>{pedagogy.eyebrow || 'Pedagogy'}</span>
                  </div>
                  <h2 className="text-2xl sm:text-4xl font-black font-heading text-[color:rgb(var(--tw-ink-900))] tracking-tight mb-3">
                    {pedagogy.title}
                  </h2>
                  <p className="text-sm text-gray-600 leading-relaxed mb-6">
                    {pedagogy.description}
                  </p>

                  {/* 70/30 split bar */}
                  <div className="flex items-center gap-3 mb-6">
                    <span className="text-xs font-mono font-bold text-[color:rgb(var(--tw-ink-900))]">{pedagogy.handsOnPercent}% Hands-On</span>
                    <div className="flex-1 h-2.5 rounded-full overflow-hidden bg-gray-100 flex">
                      <div className="h-full bg-[rgb(var(--tw-ink-900))]" style={{ width: `${pedagogy.handsOnPercent}%` }} />
                      <div className="h-full bg-[rgb(var(--tw-gold-500))]" style={{ width: `${pedagogy.theoryPercent}%` }} />
                    </div>
                    <span className="text-xs font-mono font-bold text-[color:rgb(var(--tw-blue-700))]">{pedagogy.theoryPercent}% Theory</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    {(pedagogy.pillars || []).map((pil, i) => {
                      const Icon = pedagogyIcons[pil.icon] || Terminal;
                      return (
                        <div key={i} className="p-4 rounded-2xl border border-gray-200 bg-[#fafbf9] hover:border-[rgb(var(--tw-ink-900)/30%)] transition-colors">
                          <div className="w-9 h-9 rounded-xl bg-[rgb(var(--tw-ink-900))] text-[color:rgb(var(--tw-gold-400))] flex items-center justify-center mb-3">
                            <Icon className="w-4 h-4" />
                          </div>
                          <h3 className="text-sm font-bold text-[color:rgb(var(--tw-ink-900))] mb-1">{pil.title}</h3>
                          <p className="text-[11px] text-gray-600 leading-relaxed">{pil.desc}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Institutional stats */}
                <div className="lg:col-span-5 grid grid-cols-2 gap-4">
                  {(pedagogy.stats || []).map((st, i) => (
                    <div key={i} className="p-5 rounded-2xl bg-gradient-to-br from-[rgb(var(--tw-ink-900))] to-[rgb(var(--tw-ink-900))] text-white text-center shadow-sm">
                      <div className="text-xl sm:text-2xl font-black font-heading text-[color:rgb(var(--tw-gold-400))]">{st.value}</div>
                      <div className="text-[11px] text-gray-300 mt-1 font-medium">{st.label}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* The public Leadership & Faculty roster was removed at the client's request:
           candidates were shown the full team/client list there. The roster data is
           kept in the CMS (SiteSettings.leadership), so nothing is lost — only the
           public section is gone. */}
        {/* ── Sister Company / Staffing Alliance ────────────────────────── */}
        {sisterCompany.enabled !== false && show('sisterCompany') && (
          <section className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-7xl mb-10 text-left">
            <div className="rounded-3xl bg-gradient-to-br from-[rgb(var(--tw-ink-900))] via-[rgb(var(--tw-ink-900))] to-[rgb(var(--tw-ink-800))] text-white p-5 sm:p-6 shadow-2xl border border-[rgb(var(--tw-blue-700))] relative overflow-hidden">
              <div className="pointer-events-none absolute -right-20 -top-20 w-80 h-80 rounded-full bg-[rgb(var(--tw-gold-500)/10%)] blur-3xl" />

              <div className="relative z-10">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[rgb(var(--tw-gold-500)/15%)] border border-[rgb(var(--tw-gold-500)/40%)] text-[color:rgb(var(--tw-gold-400))] text-xs font-bold font-heading uppercase tracking-wider mb-4">
                  <Handshake className="w-3.5 h-3.5" />
                  <span>{sisterCompany.eyebrow}</span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  <div className="lg:col-span-5">
                    {/* Explicit light colour: the base stylesheet paints every
                        heading #002060, which is the same navy as this card —
                        without it the headline rendered invisible. */}
                    <h2 className="text-xl sm:text-2xl font-black font-heading tracking-tight mb-3 text-white">
                      {sisterCompany.headline}
                    </h2>

                    <div className="flex items-center gap-3 mb-4">
                      <div className="px-3 py-1.5 rounded-xl bg-white/10 border border-white/20 font-bold text-sm">{sisterCompany.name}</div>
                      <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[rgb(var(--tw-gold-500)/20%)] text-[color:rgb(var(--tw-gold-400))] border border-[rgb(var(--tw-gold-500)/40%)]">
                        {sisterCompany.badge}
                      </span>
                    </div>

                    <p className="text-xs text-[#FFD9D9]/80 flex items-center gap-1.5 mb-4">
                      <MapPin className="w-3.5 h-3.5 text-[color:rgb(var(--tw-gold-400))]" />
                      {sisterCompany.location}
                    </p>

                    <p className="text-sm text-gray-200 italic border-l-2 border-[rgb(var(--tw-gold-500))] pl-4 mb-4">
                      &ldquo;{sisterCompany.tagline}&rdquo;
                    </p>

                    <p className="text-xs text-gray-300 leading-relaxed mb-6">
                      {sisterCompany.description}
                    </p>

                    <div className="grid grid-cols-3 gap-3">
                      {[
                        { v: sisterCompany.stats?.shortlistHours, l: sisterCompany.stats?.shortlistLabel },
                        { v: sisterCompany.stats?.vetted, l: sisterCompany.stats?.vettedLabel },
                        { v: sisterCompany.stats?.placement, l: sisterCompany.stats?.placementLabel },
                      ].map((s, i) => (
                        <div key={i} className="p-3 rounded-2xl bg-white/5 border border-white/10 text-center">
                          <div className="text-xl font-black font-heading text-[color:rgb(var(--tw-gold-400))]">{s.v}</div>
                          <div className="text-[10px] text-gray-300 mt-0.5">{s.l}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="lg:col-span-7 space-y-2.5">
                    {(sisterCompany.services || []).map((svc, i) => (
                      <div key={i} className="flex items-start gap-3 p-3.5 rounded-2xl bg-white/5 border border-white/10 hover:bg-white/10 transition-colors">
                        <CheckCircle2 className="w-4 h-4 text-[color:rgb(var(--tw-gold-400))] shrink-0 mt-0.5" />
                        <div>
                          <div className="text-xs font-bold text-white">{svc.title}</div>
                          <div className="text-[11px] text-gray-300 leading-relaxed">{svc.desc}</div>
                        </div>
                      </div>
                    ))}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                      <div className="p-3.5 rounded-2xl bg-[rgb(var(--tw-gold-500)/10%)] border border-[rgb(var(--tw-gold-500)/30%)] flex items-center gap-2.5 text-xs text-[#FFD9D9]">
                        <Briefcase className="w-4 h-4 text-[color:rgb(var(--tw-gold-400))] shrink-0" />
                        Direct internal referrals for certified graduates
                      </div>
                      <Link to="/careers" className="p-3.5 rounded-2xl bg-white text-[color:rgb(var(--tw-ink-900))] font-bold text-xs flex items-center justify-between gap-2 hover:bg-[rgb(var(--tw-sand-200))] transition-colors">
                        <span className="flex items-center gap-2"><TrendingUp className="w-4 h-4" /> View Live Partner Jobs</span>
                        <ArrowRight className="w-4 h-4" />
                      </Link>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Global Vision Visual Banner */}
        {show('cta') && (
        <section className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-7xl mb-10 text-center">
          <div className="p-6 sm:p-7 rounded-3xl bg-gradient-to-br from-[rgb(var(--tw-ink-900))] to-[#0f1b11] text-white shadow-2xl aft-panel-3d aft-sheen relative overflow-hidden">
            <div className="max-w-2xl mx-auto space-y-4 relative z-10">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-[color:rgb(var(--tw-gold-400))] text-xs font-mono font-bold uppercase">
                Worldwide Impact
              </div>
              <h3 className="text-2xl sm:text-4xl font-black font-heading tracking-tight text-white">
                Empowering Engineers Across 34+ Countries
              </h3>
              <p className="text-xs sm:text-sm text-gray-300 leading-relaxed">
                Whether you are pivoting from traditional software engineering to generative AI or breaking into ethical hacking, our structured US-accredited curriculum gives you the proven technical credentials employers trust.
              </p>
              <div className="pt-2 flex flex-wrap justify-center gap-4">
                <Link to="/courses" className="elms-btn-primary !bg-[rgb(var(--tw-gold-600))] !text-white hover:!bg-[rgb(var(--tw-gold-600))]">
                  <span>Explore Fellowship Tracks</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link to="/careers" className="elms-btn-ghost !text-white border !border-white/30 hover:!bg-white/10">
                  <span>View Live Hiring Partners</span>
                </Link>
              </div>
            </div>

            <div className="mt-8 flex justify-center aft-3d-scene">
              <Tilt3D
                slot="about-worldwide"
                src={worldwideArt}
                fallbackSrc={engineeringTeamSvg}
                alt={illustrationAltFor(settings, 'about-worldwide', 'Worldwide Tech Engineering Cohort')}
                className={
                  isRasterArtwork(worldwideArt)
                    ? 'w-full max-w-md aspect-[16/10] object-cover rounded-2xl ring-1 ring-white/15'
                    : 'w-full max-w-md h-auto object-contain'
                }
                intensity={14}
                idle={7}
              />
            </div>
          </div>
        </section>
        )}

        {/* Institutional & Admissions FAQ */}
        {show('faqs') && (
        <section className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-5xl mb-10">
          <FaqAccordion
            initialCategory="Admissions"
            title="Institutional & Admissions Questions"
          />
        </section>
        )}
      </main>

      <Footer />
    </div>
  );
}
