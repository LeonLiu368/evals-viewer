#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 0,
    "eligible": "unknown"
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [],
    "unknown_members": [
      "Ana",
      "Pedro",
      "Esperanza",
      "Olivia",
      "Xavier"
    ]
  },
  "missing_information": [
    {
      "document": "pay_stubs",
      "member": "Ana"
    }
  ],
  "snap": {
    "eligible": "unknown",
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [],
    "unknown_members": [
      "Xavier"
    ]
  }
}
EOF
