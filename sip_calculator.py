def _sip_factor(annual_return, years):
    """Future value of Rs.1 invested at the start of every month (annuity due)."""
    r = annual_return / 12 / 100
    n = years * 12
    if n <= 0:
        return 0.0
    if r == 0:
        return float(n)
    return (((1 + r) ** n - 1) / r) * (1 + r)


def calculate_sip(monthly_investment, annual_return, years):
    monthly_investment = max(0, monthly_investment or 0)
    years = max(0, years or 0)
    annual_return = annual_return or 0

    future_value = monthly_investment * _sip_factor(annual_return, years)
    total_invested = monthly_investment * years * 12
    total_returns = future_value - total_invested

    return {
        "monthly_investment" : monthly_investment,
        "annual_return"      : annual_return,
        "years"              : years,
        "total_invested"     : round(total_invested),
        "future_value"       : round(future_value),
        "total_returns"      : round(total_returns),
        "wealth_gained"      : round((total_returns / total_invested) * 100, 2) if total_invested else 0.0,
        "monthly_at_maturity": round(future_value / (years * 12)) if years else 0
    }

def calculate_goal_sip(target_amount, annual_return, years):
    factor = _sip_factor(annual_return or 0, max(0, years or 0))
    if factor <= 0 or not target_amount or target_amount <= 0:
        return 0
    return round(target_amount / factor)

def get_sip_suggestions(monthly_investment, years):
    suggestions = []
    
    nifty    = calculate_sip(monthly_investment, 12, years)
    fd       = calculate_sip(monthly_investment, 7, years)
    flexi    = calculate_sip(monthly_investment, 14, years)

    suggestions.append(f"Nifty 50 Index Fund (12% avg): Rs.{nifty['future_value']:,} in {years} years")
    suggestions.append(f"Flexi Cap Fund (14% avg): Rs.{flexi['future_value']:,} in {years} years")
    suggestions.append(f"FD comparison (7%): Rs.{fd['future_value']:,} in {years} years")
    suggestions.append(f"SIP vs FD extra gain: Rs.{nifty['future_value'] - fd['future_value']:,}")

    return suggestions

if __name__ == "__main__":
    result = calculate_sip(5000, 12, 10)
    print("\n" + "="*45)
    print("   SIP CALCULATION RESULT")
    print("="*45)
    for k, v in result.items():
        print(f"  {k:25} : {v}")
    
    print("\n  Suggestions:")
    for s in get_sip_suggestions(5000, 10):
        print(f"  → {s}")
    
    print(f"\n  Goal Planning:")
    goal = calculate_goal_sip(1000000, 12, 10)
    print(f"  Rs.10L in 10 years → Rs.{goal}/month SIP needed")
    