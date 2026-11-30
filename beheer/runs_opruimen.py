"""Runs die nog als 'bezig' staan, afmelden als geannuleerd.

Een run draait als proces in de werk-container. Start die container opnieuw
(een uitrol, een herstart), dan stopt het proces, maar in Dagster blijft de run
op STARTED staan. Omdat Dagster één run tegelijk draait (dagster.yaml), wacht
daarna alles in de rij tot de run na twee uur wordt afgebroken.

Het installatiescript stopt eerst dagster-daemon (geen nieuwe runs), draait dit
in de webserver, en start dan alles opnieuw:

    python -m beheer.runs_opruimen
"""

from dagster import DagsterInstance, DagsterRunStatus, RunsFilter

BEZIG = [DagsterRunStatus.STARTING, DagsterRunStatus.STARTED, DagsterRunStatus.CANCELING]


def opruimen(instance=None):
    instance = instance or DagsterInstance.get()
    runs = instance.get_runs(filters=RunsFilter(statuses=BEZIG))
    for run in runs:
        instance.report_run_canceled(run, message="Afgebroken: de werk-container start opnieuw (uitrol of herstart).")
        print(f"  {run.job_name} {run.run_id[:8]}: afgemeld")
    return len(runs)


if __name__ == "__main__":
    print(f"{opruimen()} runs afgemeld die nog als bezig stonden.")
