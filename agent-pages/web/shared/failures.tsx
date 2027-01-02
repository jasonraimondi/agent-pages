/** A line about a failure. One that the page tries again by itself looks different from one that needs the user. */
export const failedLine = (text: string, isRetried = false) => (
  <span className={isRetried ? 'retrying' : 'refused'}>{text}</span>
);

/** The bar after a Submit without an answer, or with one of a server in trouble. `what` may have arrived. */
export const noReply = (status: number, what: string, advice = '') => (
  <>
    <strong className="retrying">
      {status === 0 ? 'No reply from the server.' : 'The server had a problem.'}
    </strong>
    {` ${what} This page checks again by itself.${advice}`}
  </>
);
/** The bar after a Submit or Abort that failed while nobody knows whether an `earlier` one without an answer arrived. */
export const mayHaveArrived = (earlier: string, what: string, why: string) => (
  <>
    <strong className="retrying">An earlier {earlier} may have arrived.</strong>
    {` Not ${what} this time: ${why}`}
  </>
);
export const SUBMIT_AGAIN = ' You can also submit again: nothing is sent twice.';
