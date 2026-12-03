'use strict';
// Review-only Smart Recovery: preserve verified topic and the exact approved-photo candidate.
function createHomeRecoveryProposal({draft,review,viralEvidence,imageSha256}={}){
 if(!draft||!review?.visualPass||review.matchPass||review.approved||!review.suggestion?.usable)return null;
 if(typeof viralEvidence?.topic!=='string'||!viralEvidence.topic.trim())return null;
 if(typeof imageSha256!=='string'||!/^[a-f0-9]{64}$/i.test(imageSha256))return null;
 const s=review.suggestion;
 if(![s.headline,s.context,s.question].every(x=>typeof x==='string'&&x.trim()))return null;
 return Object.freeze({
  status:'RECOVERY_PROPOSED_REQUIRES_EDITORIAL_REVIEW',
  sourceDraftSlug:draft.slug||null,
  originalViralTopic:viralEvidence.topic,
  viralEvidenceId:viralEvidence.id||null,
  imageSha256:imageSha256.toLowerCase(),
  headline:s.headline.trim(),context:s.context.trim(),question:s.question.trim(),
  requiresNewVisual:false,webApproved:false,distributionApproved:false
 });
}
module.exports={createHomeRecoveryProposal};
