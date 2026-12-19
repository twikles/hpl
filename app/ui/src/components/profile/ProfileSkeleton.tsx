import Skel from "../Skeleton";

/** Gabarit de chargement du profil (même grille que `ProfileView`). */
export default function ProfileSkeleton() {
  return (
    <div className="profile-grid" aria-hidden="true">
      <div className="pcol">
        <div className="card id-card">
          <Skel w={88} h={88} r={18} />
          <div className="id-text">
            <Skel w={180} h={30} />
            <Skel w={110} h={12} />
          </div>
        </div>
        {[0, 1].map((i) => (
          <div className="rank-card" key={i}>
            <Skel w={70} h={10} />
            <div className="rank-main">
              <Skel w={48} h={48} r={12} />
              <Skel w={120} h={20} />
            </div>
            <Skel w="100%" h={4} />
          </div>
        ))}
      </div>
      <div className="pcol">
        <div className="card">
          <Skel w={120} h={10} />
          <Skel w="100%" h={180} r={8} style={{ marginTop: 16 }} />
        </div>
        <div className="card">
          <Skel w={160} h={10} />
          {[0, 1, 2].map((i) => (
            <Skel key={i} w="100%" h={40} r={8} style={{ marginTop: 10 }} />
          ))}
        </div>
      </div>
    </div>
  );
}
