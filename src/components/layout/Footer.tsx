import { useRouter } from '../../hooks/useRouter';
import { NewsletterForm } from '../ui/WebsiteBlocks';

export function Footer() {
  const { navigate } = useRouter();

  return (
    <footer className="bg-[#0F172A] text-slate-300 border-t border-slate-800">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-14">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-10">
          <div className="md:col-span-4 space-y-4">
            <div>
              <p className="font-display text-xl font-bold text-white tracking-tight">Waxbaro</p>
              <p className="mt-1 text-sm text-slate-400">Learn. Teach. Grow.</p>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed max-w-sm">
              Structured online learning, instructor-led curricula, verified assessments, and digital certificates built for modern learners and educators.
            </p>
            <div className="pt-2">
              <p className="text-xs font-semibold text-white mb-2">Weekly Learning Updates</p>
              <NewsletterForm source="footer" dark />
            </div>
          </div>

          <div className="md:col-span-2 md:col-start-6">
            <p className="font-display text-sm font-semibold text-white">Platform</p>
            <ul className="mt-3 space-y-2.5 text-sm">
              <li>
                <button type="button" onClick={() => navigate('/')} className="hover:text-white transition-colors">
                  Home
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/courses')} className="hover:text-white transition-colors">
                  Courses
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/categories')} className="hover:text-white transition-colors">
                  Categories
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/instructors')} className="hover:text-white transition-colors">
                  Instructors
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/verify')} className="hover:text-white transition-colors">
                  Verify Certificate
                </button>
              </li>
            </ul>
          </div>

          <div className="md:col-span-3">
            <p className="font-display text-sm font-semibold text-white">Company &amp; Editorial</p>
            <ul className="mt-3 space-y-2.5 text-sm">
              <li>
                <button type="button" onClick={() => navigate('/about')} className="hover:text-white transition-colors">
                  About Us
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/blog')} className="hover:text-white transition-colors">
                  Educational Blog
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/teach')} className="hover:text-white transition-colors">
                  Become an Instructor
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/register')} className="hover:text-white transition-colors">
                  Student Registration
                </button>
              </li>
            </ul>
          </div>

          <div className="md:col-span-2">
            <p className="font-display text-sm font-semibold text-white">Support &amp; Legal</p>
            <ul className="mt-3 space-y-2.5 text-sm">
              <li>
                <button type="button" onClick={() => navigate('/contact')} className="hover:text-white transition-colors">
                  Contact Us
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/faq')} className="hover:text-white transition-colors">
                  FAQ
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/privacy')} className="hover:text-white transition-colors">
                  Privacy Policy
                </button>
              </li>
              <li>
                <button type="button" onClick={() => navigate('/terms')} className="hover:text-white transition-colors">
                  Terms &amp; Conditions
                </button>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 pt-8 border-t border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-400">
          <p>&copy; {new Date().getFullYear()} Waxbaro Learning Systems. All rights reserved.</p>
          <p>Learn. Teach. Grow.</p>
        </div>
      </div>
    </footer>
  );
}
